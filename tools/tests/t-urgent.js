// A patient in trouble reaches a person (owner, 7 Dec 2026, "cheyyi").
// On Sunday 6 Dec a patient wrote that his face had swollen and was burning
// after the medicines; he asked five times for a call, the agent said five
// times "team ki alert chesanu", and nobody wrote to him. Now a reaction after
// a treatment, and any reply that says the team was told, raise the alarm by
// code — to the owner, the lead phones and the doctors.
process.env.WA_MERGE_MS = "0";
process.env.WA_AI_RETRY_MS = "0";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

process.env.ADMIN_PHONES = "9010427777";
process.env.WA_WEBHOOK_TOKEN = "hook"; process.env.WA_CLOUD_TOKEN = "cloud"; process.env.WA_PHONE_ID_ALLOWLIST = "111";
process.env.WA_AGENT_ENABLED = "1"; process.env.ANTHROPIC_API_KEY = "test"; process.env.LEAD_NOTIFY_PHONES = "9989325777";
const stub = (n, e) => { const p = path.join(API, n); require.cache[p] = { id: p, filename: p, loaded: true, exports: e }; };
stub("_admin.js", { isAdmin: () => false, handle: async () => null, fmtIst: () => "" });
stub("_hr.js", { handle: async () => null });
stub("_clinic.js", { forwardLead: async () => ({ attempted: false }) });
stub("_voice.js", { VOICE_CTX: "", stripForTts: (s) => s, synthesize: async () => null, transcribe: async () => null });
stub("_push.js", { enabled: () => false, notifyCap: async () => ({ ok: true }), send: async () => ({ ok: true }) });

let claude = [];
global.fetch = async (url, opt) => {
  if (String(url).includes("api.anthropic.com")) {
    const body = JSON.parse(opt.body);
    const sys = Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : String(body.system || "");
    if (/You fix one WhatsApp reply/.test(sys)) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "Sare andi 🙏" }] }) };
    if (/quality reviewer/.test(sys)) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "{}" }] }) };
    const next = claude.length ? claude.shift() : { reply: "Sare andi 🙏 Em problem undi?", lead: null };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(next) }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

const wa = h.load("whatsapp");
let mid = 0;
const say = (from, text) => new Promise((resolve) => {
  const res = { _c: 200, setHeader() {}, status(c) { this._c = c; return this; }, json(o) { resolve(o); return this; }, send() { resolve(); return this; }, end() { resolve(); return this; } };
  wa({ method: "POST", headers: {}, query: { token: "hook" }, body: { object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Ravi" } }],
    messages: [{ id: "ug" + (++mid), from: "91" + from, type: "text", text: { body: text } }] } }] }] } }, res);
});
const alerts = () => h.sent.filter((s) => s[0] === "wa" && /URGENT/.test(String(s[2] || "")));

(async () => {
  const U = wa.urgentReason;
  console.log("  — what counts —");
  is(!!U("Naku mrng numchi mokham, chethulu dadurlu, pokkulu vachayi evi vadina tharuvatha", "Sare"), true, "rashes after using the medicines is urgent");
  is(!!U("Avirulu, Mantaluga undhi face motham cream pettaka", ""), true, "burning after the cream is urgent");
  is(!!U("Peel tarvata vapu vachindi", ""), true, "swelling after a peel is urgent");
  is(!!U("Transplant tarvata vapu untunda?", ""), false, "a question about swelling after a transplant is not");
  is(!!U("Hair fall ekkuvaga undi", ""), false, "ordinary hair fall is not");
  is(!!U("Ok", "Mee vishayam team ki alert chesanu, vaallu call chestaru."), true, "a reply that says the team was told raises it");
  is(!!U("Ok", "Assessment ki repu randi andi."), false, "an ordinary reply does not");
  is([!!U("cv", "📄 Document vachindi — HR team ki pampanu ✅"), !!U("6:30 ki vastanu", "Mee slot alage unchutanu, team ki cheptanu.")], [false, false], "nor \"team ki cheptanu\" about an HR document or a late arrival");
  is(!!U("help", "Mee vishayam team ki cheptunnanu — vapu perigite hospital emergency ki vellandi."), true, "but it does in a chat about something going wrong");

  console.log("\n  — who hears it —");
  h.run(["HSET", "staff:users", "9876511111", JSON.stringify({ name: "Dr. N", role: "doctor", off: false }), "9876522222", JSON.stringify({ name: "Rec", role: "reception", off: false }), "9876533333", JSON.stringify({ name: "Dr. Old", role: "doctor", off: true })]);
  h.sent.length = 0;
  claude.push({ reply: "Creams apandi, challa neellu tho kadagandi. Vapu perigite emergency ki vellandi.", lead: null });
  await say("9876506001", "Cream pettaka face motham mantaluga undi, dadurlu vachayi");
  const to = alerts().map((s) => s[1]).sort();
  is(to.includes("9010427777") && to.includes("9989325777"), true, "the owner and the lead phone are told, though the model flagged nothing");
  is(to.includes("9876511111"), true, "and the doctor");
  is([to.includes("9876522222"), to.includes("9876533333")], [false, false], "not reception, not a doctor whose access is off");
  is(/9876506001/.test(String((alerts()[0] || [])[2])), true, "the alert carries the patient's number");

  h.sent.length = 0;
  claude.push({ reply: "Mee vishayam team ki alert chesanu andi 🙏", lead: null });
  await say("9876506001", "Evaraina call cheyandi");
  is(alerts().length, 0, "within two hours the same patient does not alarm everyone again");

  h.sent.length = 0;
  claude.push({ reply: "Mee vishayam team ki ippude alert chesanu, vaallu call chestaru 🙏", lead: null });
  await say("9876506002", "Naaku doctor tho matladali");
  is(alerts().length > 0, true, "a new patient told 'team ki alert chesanu' gets a real alert behind it");

  console.log("\n  — never held back —");
  const src = require("fs").readFileSync(path.join(API, "_notify.js"), "utf8");
  is(/n > TEAM_TPL_CAP && !\(tpl && tpl\.urgent\)/.test(src), true, "the daily cap on team templates does not hold an urgent alert");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nall good");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
