// Hair transplant chats may carry the package price (owner, 3 Dec 2026,
// "cheyyi"). In the month before, 23 of 56 transplant enquiries asked the
// price; the agent could not say the ₹59,999 the poster and the website
// already print, and the chats went quiet. Every other treatment price is
// still cut out. Runs the real WhatsApp handler with Meta and the model stubbed.
process.env.WA_MERGE_MS = "0";
process.env.WA_AI_RETRY_MS = "0";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const REAL_NOW = Date.now;
let NOW = Date.parse("2026-12-03T06:00:00Z");
Date.now = () => NOW;

process.env.ADMIN_PHONES = "9010427777";
process.env.WA_WEBHOOK_TOKEN = "hook"; process.env.WA_CLOUD_TOKEN = "cloud"; process.env.WA_PHONE_ID_ALLOWLIST = "111";
process.env.WA_AGENT_ENABLED = "1"; process.env.ANTHROPIC_API_KEY = "test"; process.env.LEAD_NOTIFY_PHONES = "9989325777";
const stub = (n, e) => { const p = path.join(API, n); require.cache[p] = { id: p, filename: p, loaded: true, exports: e }; };
stub("_admin.js", { isAdmin: () => false, handle: async () => null, fmtIst: () => "" });
stub("_hr.js", { handle: async () => null });
stub("_clinic.js", { forwardLead: async () => ({ attempted: false }) });
stub("_voice.js", { VOICE_CTX: "", stripForTts: (s) => s, synthesize: async () => null, transcribe: async () => null });
stub("_push.js", { enabled: () => false, notifyCap: async () => ({ ok: true }), send: async () => ({ ok: true }) });

let claude = [], systems = [];
global.fetch = async (url, opt) => {
  const u = String(url);
  if (u.includes("api.anthropic.com")) {
    const body = JSON.parse(opt.body);
    const sys = Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : String(body.system || "");
    if (/You fix one WhatsApp reply/.test(sys)) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "Doctor chusi exact cost cheptaru andi 🙏 Repu morning vastara?" }] }) };
    if (/quality reviewer/.test(sys)) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "{}" }] }) };
    systems.push(sys);
    const next = claude.length ? claude.shift() : { reply: "Sare andi 🙏 Em problem undi?", lead: null };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(next) }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

const L = require(path.join(API, "_lint.js"));
const P = require(path.join(API, "_prices.js"));
const wa = h.load("whatsapp");
let mid = 0;
const say = (from, text) => new Promise((resolve) => {
  const res = { _c: 200, setHeader() {}, status(c) { this._c = c; return this; }, json(o) { resolve(o); return this; }, send() { resolve(); return this; }, end() { resolve(); return this; } };
  wa({ method: "POST", headers: {}, query: { token: "hook" }, body: { object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Ravi" } }],
    messages: [{ id: "hp" + (++mid), from: "91" + from, type: "text", text: { body: text } }] } }] }] } }, res);
});
const lastOut = (ph) => { const m = h.run(["LRANGE", `ib:m:${ph}`, "0", "-1"]).map((x) => JSON.parse(x)).filter((x) => x.dir === "out"); return (m[0] || {}).text || ""; };   // the thread list is newest first

(async () => {
  h.run(["SET", P.KEY, JSON.stringify({ mode: "consult", consult: 300 })]);

  console.log("  — a hair transplant chat —");
  await say("9876504001", "Hair transplant cheyinchukovali, batta vastondi");
  claude.push({ reply: "FUE hair transplant package ₹59,999 all-inclusive andi — surgery + medical expenses, 3,000 grafts varaku, 6 January varaku. Enni grafts kavalo surgeon free scalp assessment lo chustaru. Repu 11 AM vastara?", lead: null });
  await say("9876504001", "price entha?");
  const r1 = lastOut("9876504001");
  is(/₹59,999/.test(r1), true, "the package price reaches the patient who asked it");
  is(/3,000 grafts/.test(r1), true, "with the grafts it covers");
  is(/consultation ₹300/.test(r1), false, "and no ₹300 fee line beside a free assessment");
  is(/HAIR TRANSPLANT PACKAGE[\s\S]*MAY say it/.test(systems[systems.length - 1]), true, "the agent's brief says it may say the package price");

  claude.push({ reply: "3,500 grafts ayithe ₹69,999 avutundi andi — 3,000 daatina prathi graft ki ₹20. Exact count surgeon chustaru. Repu vastara?", lead: null });
  await say("9876504001", "3500 grafts kavali ante entha");
  is(/₹69,999/.test(lastOut("9876504001")), true, "an honest total beyond 3,000 grafts stands");

  claude.push({ reply: "Hair transplant ₹45,000 ki chestamu andi. Repu vastara?", lead: null });
  await say("9876504001", "discount undha");
  is(/45,000/.test(lastOut("9876504001")), false, "a made-up transplant figure is still cut");

  console.log("\n  — every other treatment —");
  await say("9876504002", "Face meeda pimples marks unnayi");
  claude.push({ reply: "Chemical peel ₹2,500 per sitting andi. Repu vastara?", lead: null });
  await say("9876504002", "price entha?");
  is(/2,500/.test(lastOut("9876504002")), false, "an acne treatment price is still cut out");
  claude.push({ reply: "Mana clinic lo hair transplant package ₹59,999 kuda undi andi. Repu vastara?", lead: null });
  await say("9876504002", "inka emi offers unnayi");
  is(/59,999/.test(lastOut("9876504002")), true, "the package price stands when the reply itself is about the transplant");

  console.log("\n  — the reviewer —");
  is(/59,999[\s\S]*NOT a fault/.test(P.judgeNote({ mode: "consult", consult: 300 })), true, "the daily reviewer is told the package price is not a fault");

  console.log("\n  — after the package —");
  NOW = Date.parse("2027-01-08T06:00:00Z");
  is(L.htAllowed().length, 0, "on 8 January the package price is no longer allowed");
  is(/59,999/.test(P.judgeNote({ mode: "consult", consult: 300 })), false, "and the reviewer stops allowing it");
  Date.now = REAL_NOW;

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nall good");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
