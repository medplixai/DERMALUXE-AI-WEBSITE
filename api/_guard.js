// Shared security helpers for API endpoints.
// (Underscore-prefixed files in /api are not exposed as routes on Vercel.)
const crypto = require("crypto");

// Constant-time string comparison for secrets (admin keys, webhook tokens).
function safeEqual(a, b) {
  const A = Buffer.from(String(a || ""));
  const B = Buffer.from(String(b || ""));
  if (A.length !== B.length) return false;
  return crypto.timingSafeEqual(A, B);
}

// Who may run a scheduled job.
//
// Vercel's scheduler sends the bearer; a person running one by hand sends
// ?key= or an x-admin-key header, and either secret is accepted there since
// both are equally secret.
//
// It refuses when NEITHER secret is configured. Every cron here used to be
// written `if (process.env.CRON_SECRET) { ...check the bearer... }`, which
// skips the check entirely the moment that one variable goes missing — and
// these jobs publish to Instagram and Facebook, message patients, and write
// backups. Failing open on an absent environment variable is not something to
// leave lying in six files, so it lives here once.
function cronAuth(req) {
  const q = (req && req.query) || {};
  const hd = (req && req.headers) || {};
  const secrets = [process.env.CRON_SECRET, process.env.ADMIN_KEY].filter(Boolean);
  if (!secrets.length) return { ok: false, byCron: false, byAdmin: false, note: "CRON_SECRET / ADMIN_KEY unset — nothing may run this" };
  const byCron = !!process.env.CRON_SECRET && String(hd.authorization || "") === `Bearer ${process.env.CRON_SECRET}`;
  const given = String(hd["x-admin-key"] || q.key || "");
  const byKey = given.length > 0 && secrets.some((sec) => safeEqual(given, sec));
  // Only the admin key stands in for a person: the cron secret is the
  // scheduler's, and jobs that gate destructive overrides check byAdmin.
  const byAdmin = given.length > 0 && !!process.env.ADMIN_KEY && safeEqual(given, process.env.ADMIN_KEY);
  return { ok: byCron || byKey, byCron, byAdmin };
}

// Where the clinic's data lives, and how to talk to it.
//
// Two stores are understood. The original is Upstash Redis, reached over its
// REST endpoint. The other is Postgres — the clinic's own schema inside the
// group's Supabase project in Mumbai — which answers the same Redis commands
// through one database function. The application above this line cannot tell
// them apart: it sends ["LRANGE","dl_leads","0","199"] to either and gets the
// same answer back.
//
// KV_PRIMARY decides. Until it says "supabase", nothing reads or writes the
// Postgres copy except the migration endpoint, which names both explicitly.
// Flipping it is the cutover; flipping it back is the way out.
function kvConfig() {
  const env = process.env;
  if (env.KV_PRIMARY === "supabase") {
    const url = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
    const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
    if (url && key) return { kind: "pg", url, key };
    console.error("kv: KV_PRIMARY=supabase but SUPABASE_URL / SUPABASE_SERVICE_KEY are missing — staying on Redis");
  }
  let url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  let token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    for (const k of Object.keys(env)) {
      if (!url && (k.endsWith("KV_REST_API_URL") || k.endsWith("UPSTASH_REDIS_REST_URL"))) url = env[k];
      if (!token && !k.includes("READ_ONLY") && (k.endsWith("KV_REST_API_TOKEN") || k.endsWith("UPSTASH_REDIS_REST_TOKEN"))) token = env[k];
    }
  }
  return url && token ? { kind: "redis", url, token } : null;
}

// The Postgres side of the house. One function call carries one command, or a
// whole batch of them, and hands back exactly what Redis would have said.
async function pgCall(cfg, fn, body) {
  const r = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error(`db ${r.status} ${t.slice(0, 200)}`);
  }
  return r.json();
}

// The store's SET is a delete and then an insert. Two SETs of the same key at
// the same moment — two phones opening Reviews, two crons marking a day — and
// the second insert meets the first's row: "duplicate key" (23505, a 409 from
// the database; seen on gplace:writeurl from 4 Nov to 7 Dec 2026). For SET NX
// that simply means the key is there, which is NX's "no". For a plain SET the
// write is tried once more, and it goes through.
const DUP_KEY = /\b23505\b|duplicate key value/;
async function kvCommand(cfg, cmd) {
  if (cfg && cfg.kind === "pg") {
    try {
      return { result: await pgCall(cfg, "dl_kv", { cmd }) };
    } catch (e) {
      const msg = String((e && e.message) || e);
      const op = String((cmd && cmd[0]) || "").toUpperCase();
      if (op === "SET" && DUP_KEY.test(msg)) {
        if (cmd.slice(3).some((a) => String(a).toUpperCase() === "NX")) return { result: null };
        try { return { result: await pgCall(cfg, "dl_kv", { cmd }) }; } catch (e2) { e = e2; }
      }
      console.error("kv:", cmd && cmd[0], e && e.message);
      return { error: String((e && e.message) || e) };
    }
  }
  const resp = await fetch(cfg.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  return resp.json();
}

// Several commands, one trip. Worth reaching for wherever a screen needs a
// handful of unrelated things at once.
async function kvPipeline(cfg, cmds) {
  if (!cmds.length) return [];
  if (cfg && cfg.kind === "pg") {
    const out = await pgCall(cfg, "dl_kv_pipe", { cmds });
    return Array.isArray(out) ? out : [];
  }
  const r = await fetch(cfg.url + "/pipeline", {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error("pipeline " + r.status + " " + (await r.text().catch(() => "")).slice(0, 160));
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error("pipeline returned " + JSON.stringify(j).slice(0, 160));
  return j.map((x) => (x && Object.prototype.hasOwnProperty.call(x, "result") ? x.result : null));
}

// A write the clinic cannot afford to lose quietly.
//
// Saving a lead sat inside an empty catch: if the database refused, the
// enquiry vanished and nothing anywhere said so. The WhatsApp alert to the
// care team still goes out, so a person hears about it — but it would never
// reach the dashboard, and nobody would know why. This says so in the logs
// and reports back, so callers can react instead of assuming.
async function kvWrite(cfg, cmd, what) {
  try {
    const r = await kvCommand(cfg, cmd);
    if (r && r.error) throw new Error(String(r.error).slice(0, 200));
    return true;
  } catch (e) {
    console.error("DATABASE WRITE FAILED —", what || cmd[0], "—", (e && e.message) || e);
    return false;
  }
}

// A hash comes back as a flat array from Redis and as an object from
// Postgres. Everywhere that reads one has to cope with both, so it is said
// once here rather than remembered at each call site.
function hashOf(v) {
  const out = {};
  if (Array.isArray(v)) { for (let i = 0; i + 1 < v.length; i += 2) out[v[i]] = v[i + 1]; }
  else if (v && typeof v === "object") Object.assign(out, v);
  return out;
}

function getIp(req) {
  const xf = req.headers["x-forwarded-for"];
  const first = (Array.isArray(xf) ? xf[0] : String(xf || "")).split(",")[0].trim();
  return first || String(req.headers["x-real-ip"] || "unknown");
}

// Only requests originating from our own site are allowed.
const ALLOWED_HOSTS = new Set([
  "dermaluxe.ai",
  "www.dermaluxe.ai",
  "dermaluxe-ai-website.vercel.app",
  "localhost",
  "127.0.0.1",
]);

function originAllowed(req) {
  const src = req.headers.origin || req.headers.referer || "";
  if (!src) return false;
  try {
    const h = new URL(src).hostname;
    if (ALLOWED_HOSTS.has(h)) return true;
    // Vercel preview deployments of this project
    if (h.startsWith("dermaluxe-ai-website") && h.endsWith(".vercel.app")) return true;
    return false;
  } catch (e) {
    return false;
  }
}

// Sliding-window-ish counter: INCR + EXPIRE on first hit.
// Fails OPEN if storage is unavailable (site keeps working), but origin
// checks still apply.
// Counting a request and giving the counter a lifetime were two trips on
// every single request. Asking for the count and the remaining lifetime
// together costs one, and the expiry only has to be set on the first request
// of a window — so the window still runs from when it opened, exactly as
// before, and the extra trip happens once an hour instead of every time.
async function rateLimit(cfg, key, limit, windowSec) {
  if (!cfg) return { allowed: true, count: 0 };
  try {
    const [n, ttl] = await kvPipeline(cfg, [["INCR", key], ["TTL", key]]);
    const count = Number(n || 0);
    if (Number(ttl) < 0) await kvCommand(cfg, ["EXPIRE", key, String(windowSec)]);
    return { allowed: count <= limit, count };
  } catch (e) {
    return { allowed: true, count: 0 };
  }
}

// --- Owner (admin) phone list -------------------------------------------------
// Single source of truth for "who is an owner" across WhatsApp admin commands,
// the staff dashboard and every owner alert. ADMIN_PHONES (env) ∪ STAFF_OWNERS
// (env, default 9010427777). All values normalised to the last 10 digits.
function phones10(v) {
  return String(v || "").split(",").map((s) => s.replace(/\D/g, "").slice(-10)).filter((x) => x.length === 10);
}
function ownerPhones() {
  return Array.from(new Set(phones10(process.env.ADMIN_PHONES).concat(phones10(process.env.STAFF_OWNERS || "9010427777"))));
}
function isOwnerPhone(digits) {
  const d = String(digits || "").replace(/\D/g, "").slice(-10);
  return d.length === 10 && ownerPhones().indexOf(d) !== -1;
}

// A write the app may send twice. On a clinic line that drops, a request can
// reach the server while its answer never reaches the phone; the phone then
// sends it again from its offline queue, and a payment is recorded twice.
// Every write from the app carries a client id (cid). The first time an id
// succeeds it is remembered for a week; after that the same id is answered
// "already done" without doing it again. Only success is remembered, so a
// write that failed can still be retried.
//
// Called as guard.idem(...) so that `this` is whichever guard the caller
// holds — the tests' in-memory one included.
async function idem(cfg, b, res) {
  const kv = (this && this.kvCommand) || kvCommand;
  const cid = String((b && b.cid) || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  if (!cfg || cid.length < 8 || !res) return false;
  const seen = await kv(cfg, ["GET", `idem:${cid}`]).catch(() => ({}));
  if (seen && seen.result) return true;
  let code = 200;
  const st = res.status.bind(res), js = res.json.bind(res);
  res.status = (c) => { code = c; return st(c); };
  res.json = (o) => (code < 300
    ? Promise.resolve(kv(cfg, ["SET", `idem:${cid}`, "1", "EX", "604800"])).catch(() => {}).then(() => js(o))
    : js(o));
  return false;
}

// When something really happened, for a write that may arrive late from the
// offline queue: the phone's own time, but never in the future and never
// further back than `backMs` — a wrong phone clock cannot file a payment
// last month.
function stamp(v, backMs) {
  const now = Date.now(), n = Number(v);
  if (!n || !isFinite(n)) return now;
  return Math.min(now, Math.max(now - (backMs || 3 * 86400000), n));
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// "Is this member in the set?" The Postgres-backed store answers
// "unsupported command SISMEMBER" (it did so silently, as {error}, and every
// caller read that as "not opted out"). SMEMBERS it does support.
async function setHas(cfg, key, member) {
  const kv = (this && this.kvCommand) || kvCommand;   // the tests swap kvCommand on the exports, like idem()
  const r = await kv(cfg, ["SMEMBERS", key]).catch(() => ({}));
  const list = (r && Array.isArray(r.result)) ? r.result : [];
  return list.includes(String(member));
}

// The Facebook page token is derived from IG_SYSTEM_TOKEN and cached for six
// hours. Keyed by a fingerprint of the system token, so a new token with new
// permissions is used at once: on 8 Nov the owner added a permission and the
// old page token, cached twenty minutes earlier, kept being refused.
function ptokKey() {
  const sys = String(process.env.IG_SYSTEM_TOKEN || "");
  return "ig:ptok:" + require("crypto").createHash("sha256").update(sys).digest("hex").slice(0, 12);
}

module.exports = { idem, stamp, cronAuth, kvConfig, kvCommand, kvPipeline, kvWrite, hashOf, setHas, getIp, originAllowed, rateLimit, today, safeEqual, phones10, ownerPhones, isOwnerPhone, ptokKey };
