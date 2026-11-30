// What the chats of 28-29 Nov 2026 showed (owner: "cheyyi"):
//  1. A patient who had booked 7:30 PM tomorrow, and confirmed it, was
//     nudged two hours later "7:30 PM slot free ga undi".
//  2. "Shave, don't wax" went to one patient at 8:45 and again at 11:46 —
//     the nudge never saw the earlier nudge.
//  3. One dropped connection to the model sent "K Madam", mid-booking, the
//     fixed clinic card.
//  4. The late answer to that went out without the editor ("Happy Mobiles
//     ekkuresi"), the one road where a price would not have been removed.
//  5. A patient with a slot already held was asked "6 PM slot ni confirm
//     cheyamantara?" because the editor wanted every reply to end in a question.
// Runs the real code with Meta and the model stubbed.
process.env.WA_MERGE_MS = "0";
process.env.WA_AI_RETRY_MS = "0";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

// Eluru 11:30 AM: a working hour for the nudges and the late answers.
let NOW = (() => { const d = new Date(); d.setUTCHours(6, 0, 0, 0); return d.getTime(); })();
Date.now = () => NOW;
const MIN = 60000;

process.env.ADMIN_PHONES = "9010427777";
process.env.WA_WEBHOOK_TOKEN = "hook"; process.env.WA_CLOUD_TOKEN = "cloud"; process.env.WA_PHONE_ID_ALLOWLIST = "111";
process.env.WA_AGENT_ENABLED = "1"; process.env.ANTHROPIC_API_KEY = "test"; process.env.LEAD_NOTIFY_PHONES = "9989325777";
const stub = (n, e) => { const p = path.join(API, n); require.cache[p] = { id: p, filename: p, loaded: true, exports: e }; };
stub("_admin.js", { isAdmin: () => false, handle: async () => null, fmtIst: () => "" });
stub("_hr.js", { handle: async () => null });
stub("_clinic.js", { forwardLead: async () => ({ attempted: false }) });
stub("_voice.js", { VOICE_CTX: "", stripForTts: (s) => s, synthesize: async () => null, transcribe: async () => null });
stub("_push.js", { enabled: () => false, notifyCap: async () => ({ ok: true }), send: async () => ({ ok: true }) });

let claude = [], bodies = [], fixes = 0;
global.fetch = async (url, opt) => {
  const u = String(url);
  if (u.includes("api.anthropic.com")) {
    const body = JSON.parse(opt.body);
    const sys = Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : String(body.system || "");
    if (/You fix one WhatsApp reply/.test(sys)) { fixes++; return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "Doctor chusi exact cost cheptaru andi 🙏 Repu morning vastara?" }] }) }; }
    if (/quality reviewer/.test(sys)) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "{}" }] }) };
    bodies.push(JSON.stringify(body.messages));
    const next = claude.length ? claude.shift() : { reply: "Sare andi 🙏 Em problem undi?", lead: null };
    if (next === "drop") throw new TypeError("fetch failed");
    if (next === 500) return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(next) }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

const IB = require(path.join(API, "_inbox.js"));
const L = require(path.join(API, "_lint.js"));
const reengage = require(path.join(API, "_reengage.js"));
const recover = require(path.join(API, "_recover.js"));
const facts = require(path.join(API, "_facts.js"));
const wa = h.load("whatsapp");
const cfg = { kind: "pg" };
let mid = 0;
const say = (from, text) => new Promise((resolve) => {
  const res = { _c: 200, setHeader() {}, status(c) { this._c = c; return this; }, json(o) { resolve(o); return this; }, send() { resolve(); return this; }, end() { resolve(); return this; } };
  wa({ method: "POST", headers: {}, query: { token: "hook" }, body: { object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Lakshmi" } }],
    messages: [{ id: "nh" + (++mid), from: "91" + from, type: "text", text: { body: text } }] } }] }] } }, res);
});
const ageThread = (ph, minsAgo) => {
  const m = JSON.parse(h.run(["GET", `ib:t:${ph}`]));
  m.ts = NOW - minsAgo * MIN; if (m.lastIn) m.lastIn = NOW - minsAgo * MIN;
  h.run(["SET", `ib:t:${ph}`, JSON.stringify(m)]);
};
const outs = (ph) => h.run(["LRANGE", `ib:m:${ph}`, "0", "-1"]).map((x) => JSON.parse(x)).filter((m) => m.dir === "out");

(async () => {
  console.log("  — a slot already held —");
  await say("9876503001", "Pimples marks ki slot kavali");
  await say("9876503002", "Pimples marks ki slot kavali");
  const Q = require(path.join(API, "_qualify.js"));
  for (const ph of ["9876503001", "9876503002"]) await Q.absorb(cfg, ph, { problem: "acne marks", village: "Eluru" }, { inboundCount: 2 });
  ageThread("9876503001", 90); ageThread("9876503002", 90);
  h.run(["LPUSH", "appt:q", JSON.stringify({ ph: "9876503001", at: NOW + 20 * 60 * MIN, name: "Lakshmi", by: "AI agent" })]);
  const cand = (await reengage.candidates(cfg)).map((c) => c.phone);
  is(cand.includes("9876503001"), false, "somebody with a slot tomorrow is not nudged, though the desk has not marked them booked");
  is(cand.includes("9876503002"), true, "the same chat without a slot still gets its one nudge");
  h.run(["DEL", "appt:q"]);
  h.run(["LPUSH", "appt:q", JSON.stringify({ ph: "9876503001", at: NOW - 3 * 24 * 60 * MIN, name: "Lakshmi" })]);
  is((await reengage.candidates(cfg)).map((c) => c.phone).includes("9876503001"), true, "a slot that is days gone does not keep them quiet for ever");
  h.run(["DEL", "appt:q"]);

  console.log("\n  — a nudge sees the nudge before it —");
  await say("9876503003", "Unwanted hair");
  await IB.log(cfg, "9876503003", { dir: "out", text: "Laser ki mundu shave cheyandi, waxing vaddu andi", by: "ai", via: "reengage" });
  await say("9876503003", "Cost ala untai");
  ageThread("9876503003", 90);
  bodies.length = 0;
  claude.push({ reply: "Monday evening 6 PM ki vastara andi?", lead: null });
  await reengage.run(cfg, 10);
  is(bodies.some((b) => /shave cheyandi, waxing vaddu/.test(b)), true, "the earlier tip is in front of the model when it writes the next nudge");

  console.log("\n  — a dropped connection —");
  claude.push("drop", { reply: "Sare andi 🙏 Repu 6 PM ki randi, Dr. Nikhitha Priyanka garu chustaru.", lead: null });
  await say("9876503004", "K Madam");
  const got = outs("9876503004").map((m) => m.text);
  is(got.length, 1, "one reply");
  is(got[0] === facts.FALLBACK_REPLY, false, "and it is the real answer, asked for once more, not the clinic card");
  claude.push(500, 500);
  await say("9876503005", "Hi");
  is(outs("9876503005")[0].text, facts.FALLBACK_REPLY, "a model that is really down still gets the clinic card, after one more try");

  console.log("\n  — the late answer goes through the editor —");
  claude.push({ reply: "PICO laser ₹8,800 per session andi. Repu vastara?", lead: null });
  fixes = 0; h.sent.length = 0;
  await recover.run(cfg, 20);
  const late = outs("9876503005").filter((m) => m.via === "recovered");
  is(late.length, 1, "the patient the card went to is answered properly");
  is(fixes > 0 && !/₹/.test(late[0].text), true, "and the editor took the price out before it went");

  console.log("\n  — no question forced on a held slot —");
  const r = { reply: "Sare andi 🙏 clinic lo direct ga pay cheyochu — UPI, cash, card anni unnayi. Repu 6 PM ki randi, Dr. Nikhitha Priyanka garu chustaru." };
  is(L.lintReply(r, "Akkadike vachaka chestanu madam", [], { booked: true }).map((f) => f.code).includes("no_next_step"), false, "a booked patient's answer may end without a question");
  is(L.lintReply(r, "Akkadike vachaka chestanu madam", [], {}).map((f) => f.code).includes("no_next_step"), true, "somebody with no slot still gets one");

  const src = require("fs").readFileSync(path.join(API, "_facts.js"), "utf8");
  is(/"6 December varaku" — never "ee month/.test(src), true, "the hair transplant offer is named by its end date, not 'this month'");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nheld slots stay quiet, and one stumble is not an outage");
  process.exit(fails ? 1 : 0);
})();
