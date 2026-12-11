// Four things the owner asked for on 11 Dec 2026 ("cheyyi"): the desk's
// booking replaces the agent's held slot (desk PDF, point 1 — booked patients
// came back on "Ippude call"), a "no" on the phone cancels it, patient photos
// are kept for the desk, and "Paid" reaches the owner.
process.env.WA_MERGE_MS = "0"; process.env.WA_AI_RETRY_MS = "0";
process.env.ADMIN_PHONES = "9010427777";
process.env.WA_WEBHOOK_TOKEN = "hook"; process.env.WA_CLOUD_TOKEN = "cloud"; process.env.WA_PHONE_ID_ALLOWLIST = "111";
process.env.WA_AGENT_ENABLED = "1"; process.env.ANTHROPIC_API_KEY = "test";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API || path.resolve("api");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const stub = (n, e) => { const p = path.join(API, n); require.cache[p] = { id: p, filename: p, loaded: true, exports: e }; };
stub("_admin.js", { isAdmin: () => false, handle: async () => null, fmtIst: () => "" });
stub("_hr.js", { handle: async () => null });
stub("_clinic.js", { forwardLead: async () => ({ attempted: false }) });
stub("_voice.js", { VOICE_CTX: "", stripForTts: (s) => s, synthesize: async () => null, transcribe: async () => null });

const PIC = Buffer.from("not really a jpeg, but its own bytes");
let claude = [];
global.fetch = async (url, opt) => {
  const u = String(url);
  if (u.includes("api.anthropic.com")) {
    const next = claude.length ? claude.shift() : { reply: "Sare andi 🙏", lead: null };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(next) }] }) };
  }
  if (/graph\.facebook\.com\/v[\d.]+\/pic/.test(u)) return { ok: true, status: 200, json: async () => ({ url: "https://media.example/pic", mime_type: "image/jpeg", file_size: PIC.length }) };
  if (u.startsWith("https://media.example/")) return { ok: true, status: 200, arrayBuffer: async () => PIC };
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

const cfg = { kind: "pg" };
const schedule = h.load("schedule");
const chatphoto = h.load("_chatphoto");
const inbox = h.load("_inbox");
const wa = h.load("whatsapp");
const q = () => (h.S.list.get("appt:q") || []).map((x) => JSON.parse(x));
const done = () => (h.S.list.get("appt:done") || []).map((x) => JSON.parse(x));
// 11 AM Eluru time, `n` days from today.
const at = (n, hh) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * 86400000)) + `T${hh}:00:00+05:30`);
const ai = (ph, when, extra) => h.run(["LPUSH", "appt:q", JSON.stringify(Object.assign({ ph, name: "Ravi", at: when, by: "AI agent", ts: Date.now() }, extra || {}))]);

let mid = 0;
const send = (from, msg) => new Promise((resolve) => {
  const res = { _c: 200, setHeader() {}, status(c) { this._c = c; return this; }, json(o) { resolve(o); return this; }, send() { resolve(); return this; }, end() { resolve(); return this; } };
  wa({ method: "POST", headers: {}, query: { token: "hook" }, body: { object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Ravi" } }],
    messages: [Object.assign({ id: "sp" + (++mid), from: "91" + from }, msg)] } }] }] } }, res);
});
const paidAlerts = () => h.sent.filter((s) => s[0] === "wa" && /Payment chesamu/.test(String(s[2] || "")));

(async () => {
  console.log("  — the desk books over the agent's slot —");
  ai("9876500001", at(1, 17), { pax: 2, with: "Amma" });
  ai("9876500002", at(1, 17));
  const r = await schedule.createAppt(cfg, { name: "hemasri" }, { ph: "9876500001", name: "Ravi", at: at(1, 17), mins: 30 });
  is(r.code, 200, "booking at the very time the agent held is not a clash with itself");
  const mine = q().filter((a) => a.ph === "9876500001");
  is([mine.length, mine[0] && mine[0].by, mine[0] && mine[0].pax], [1, "hemasri", 2], "one appointment is left, the desk's, still for two people");
  is(done().filter((a) => a.ph === "9876500001").map((a) => [a.status, !!a.ns]), [["cancelled", false]], "the agent's is filed as cancelled, not as a no-show");
  is(q().filter((a) => a.ph === "9876500002").length, 1, "another patient's slot is untouched");

  console.log("\n  — a no on the phone —");
  ai("9876500003", at(2, 11)); ai("9876500003", at(-3, 11));
  const gone = await schedule.retireAiSlots(cfg, "9876500003", "notinterested", "hemasri");
  is([gone.length, q().filter((a) => a.ph === "9876500003").length], [1, 1], "the coming slot goes; the one from an earlier day stays to be marked");
  const src = require("fs").readFileSync(path.join(API, "staff.js"), "utf8");
  is(/\["notinterested", "notravel", "dnd"\]\.includes\(o\)[\s\S]{0,200}retireAiSlots/.test(src), true, "not interested, cannot travel and do-not-call all do it");

  console.log("\n  — photos are kept —");
  h.sent.length = 0;
  claude.push({ reply: "Photo andindi andi 🙏 Hair fall entakalam nundi undi?", lead: null });
  await send("9876500004", { type: "image", image: { id: "pic1" } });
  const line = (await inbox.thread(cfg, "9876500004")).msgs.find((m) => m.dir === "in");
  is(line && line.photo, 1, "the chat line says it has a picture");
  const got = await chatphoto.read(cfg, "9876500004", line.ts);
  is([got && got.type, got && got.buf.equals(PIC)], ["image/jpeg", true], "and the same bytes come back");
  is(await chatphoto.read(cfg, "9876500005", line.ts), null, "not under another patient's number");
  is(await chatphoto.sweep(cfg, Date.now() + 91 * 86400000), 1, "after 90 days it is deleted");
  let after = null; try { after = await chatphoto.read(cfg, "9876500004", line.ts); } catch (e) { after = "gone"; }
  is(after, "gone", "and cannot be read");

  console.log("\n  — what counts as 'paid' —");
  const P = wa.paymentClaim;
  is(["Paid", "Payment done sir", "Phone pe chesanu", "Amount pampanu andi", "gpay chesa"].map((t) => P(t, "")), [true, true, true, true, true], "paid, in the ways people say it");
  is(["Can I pay tomorrow morning", "Fee entha", "Paid aa?", "Payment cheyyala?", "Not paid yet", "Online payment unda"].map((t) => P(t, "")), [false, false, false, false, false, false], "questions about paying are not");
  is(P("[📷 photo]", "Payment screenshot andukunnanu 🙏"), true, "a screenshot the agent recognises, with no words, counts");

  h.sent.length = 0;
  claude.push({ reply: "Payment screenshot andukunnanu 🙏 team verify chestundi", lead: null });
  await send("9876500006", { type: "text", text: { body: "Paid" } });
  is([paidAlerts().length > 0, paidAlerts().every((s) => String(s[1]) === "9010427777")], [true, true], "the owner is told, and only the owner");
  is(/9876500006/.test(String((paidAlerts()[0] || [])[2])), true, "with the patient's number");
  h.sent.length = 0;
  claude.push({ reply: "Sare andi", lead: null });
  await send("9876500006", { type: "text", text: { body: "Payment done" } });
  is(paidAlerts().length, 0, "once in six hours, not for every line");

  console.log(fails ? `\n    ${fails} FAILURE(S)` : "");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
