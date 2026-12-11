// The WhatsApp check of 11 Dec 2026 (owner: "cheyyii"): times the clinic does
// not sit, booking messages missing from the chat, an abusive chat that went
// on, a nudge to someone who said "next month", and an ended academy offer.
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
let claude = [], calls = 0, asked = "";
global.fetch = async (url, opt) => {
  if (String(url).includes("api.anthropic.com")) {
    calls++; asked = String(opt && opt.body);
    const next = claude.length ? claude.shift() : { reply: "Sare andi 🙏", lead: null };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(next) }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};
const cfg = { kind: "pg" };
const T = h.load("_slottimes");
const inbox = h.load("_inbox");
const schedule = h.load("schedule");
const abuse = h.load("_abuse");
const re = h.load("_reengage");
const wa = h.load("whatsapp");
let mid = 0;
const say = (from, text) => new Promise((resolve) => {
  const res = { _c: 200, setHeader() {}, status(c) { this._c = c; return this; }, json(o) { resolve(o); return this; }, send() { resolve(); return this; }, end() { resolve(); return this; } };
  wa({ method: "POST", headers: {}, query: { token: "hook" }, body: { object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Kiran" } }],
    messages: [{ id: "af" + (++mid), from: "91" + from, type: "text", text: { body: text } }] } }] }] } }, res);
});

(async () => {
  console.log("  — times the clinic does not sit —");
  // Lines the agent actually sent, 7–10 Dec.
  const bad = ["Mee slot choose cheskondi 🙏 Repu 11 AM / Repu 4 PM", "Repu slots: 11 AM, 4 PM, 6:30 PM — meeku set ayye time select cheyandi.",
    "Ee slots unnayi: Repu morning 11:00 leda saayantram 5:30.", "Meeku set ayye time select cheyyandi: 5:30 PM leda 6:30 PM."];
  is(bad.map((t) => T.fix(t, "").cut > 0), [true, true, true, true], "offers of 4 PM, 5:30 and 6:30 are taken out");
  is(/10 AM – 2 PM/.test(T.fix(bad[1], "").reply) && !/4 PM|6:30/.test(T.fix(bad[1], "").reply), true, "and the real hours are said instead");
  const fine = ["Repu 10–11 AM leda 5–6 PM — edi convenient?", "4 PM ki doctor sittings undavu andi.", "Sare andi, 5:30 PM ki clinic lo kalusthaam 😊", "Ivala 6:30 PM ki mana team call chestundi.", "Clinic Mon–Sat 9 AM – 9 PM."];
  is(fine.map((t) => T.fix(t, "").cut), [0, 0, 0, 0, 0], "real slots, a refusal, a confirmation, a call-back time and the opening hours stay");
  is(T.fix("5:30 slot ok na?", "nenu 5.30 ki vastanu").cut, 0, "a time the patient named is left alone");
  is(T.fixSlots(["Repu 10–11 AM", "Repu 4 PM", "Repu 5–6 PM"]), ["Repu 10–11 AM", "Repu 5–6 PM"], "the tap list drops it too");
  claude.push({ reply: "Repu slots: 11 AM, 4 PM, 6:30 PM undi. Meeku e time convenient?", lead: null });
  await say("9876507001", "Hair fall undi, repu vastanu");
  const sent = (await inbox.thread(cfg, "9876507001")).msgs.filter((m) => m.dir === "out").map((m) => m.text).join(" ");
  is([/4 PM|6:30/.test(sent), /10 AM – 2 PM/.test(sent)], [false, true], "so what reaches the patient is right");

  console.log("\n  — the desk's messages are in the chat —");
  await schedule.createAppt(cfg, { name: "hemasri" }, { ph: "9876507002", name: "Latha", at: Date.now() + 26 * 3600000, mins: 30, force: true });
  const m = (await inbox.thread(cfg, "9876507002")).msgs[0];
  is([m && m.via, /appointment book ayindi/.test(String(m && m.text))], ["desk", true], "a booking made at the desk shows there");
  claude.push({ reply: "Avunu andi, mee appointment unnade.", lead: null });
  await say("9876507002", "Naaku msg vachindi, adi nijamena?");
  is(/OUR CLINIC ALREADY SENT THIS PATIENT/.test(asked), true, "and the agent is told what was sent");

  console.log("\n  — a visit logged after it happened —");
  await schedule.createAppt(cfg, { name: "hemasri" }, { ph: "9876507010", name: "Walkin", at: Date.now() - 3 * 3600000, mins: 30, force: true });
  is((await inbox.thread(cfg, "9876507010")).msgs.length, 0, "no \"booked\" note for a time that has passed");
  is(/MEDICINES ONLY/.test(require("fs").readFileSync(path.join(API, "whatsapp.js"), "utf8")), true, "the agent is told medicine pick-up needs no doctor slot");

  console.log("\n  — an abusive chat —");
  const ts = Date.now() - 1000;
  h.run(["LPUSH", "dl_leads", JSON.stringify({ ts, phone: "9876507003", name: "X", concern: "Consultation" })]);
  h.sent.length = 0;
  claude.push({ reply: "…", abuse: true, lead: null });
  await say("9876507003", "ne personal number pettu");
  const th = (await inbox.thread(cfg, "9876507003")).msgs.filter((x) => x.dir === "out");
  is(th.map((x) => x.text), [abuse.LINE], "one polite line");
  is([await abuse.muted(cfg, "9876507003"), (h.S.hash.get("dl_status") || new Map()).get(`${ts}|9876507003`)], [true, "closed"], "the number is muted and off the call list");
  is(h.sent.some((s) => s[1] === "9010427777" && /Asabhya/.test(String(s[2]))), true, "the owner is told");
  const before = calls;
  await say("9876507003", "hello");
  is(calls - before, 0, "the next message gets no reply and costs nothing");
  is([await abuse.unmute(cfg, "9876507003"), await abuse.muted(cfg, "9876507003")], [true, false], "a colleague's reply puts it right");

  console.log("\n  — put off, so left alone —");
  is(["Vastale one month lo no money 💸 problum", "Ipudu kadhu one month time padathadhi", "Nene cheptanu", "Next month vastanu"].map((t) => re.DEFER.test(t)), [true, true, true, true], "next month, no money, I will tell you");
  is(["6 nelala lopu", "1 year+", "Oka nela nundi hair fall", "Repu vastanu"].map((t) => re.DEFER.test(t)), [false, false, false, false], "how long they have had it is not putting it off");

  console.log("\n  — an academy offer that has ended —");
  const docs = h.load("_docs");
  is([docs.BATCH.closed(Date.parse("2026-12-10T12:00:00+05:30")), docs.BATCH.closed(Date.parse("2026-12-11T09:00:00+05:30"))], [false, true], "open on the 10th, closed from the 11th");
  const facts = h.load("_facts").clinicFacts("WhatsApp", "");
  if (docs.BATCH.closed()) is([/49,999|FILL ALL/.test(facts), /Quote NO fee/.test(facts)], [false, true], "the agent's brief no longer carries it");

  console.log(fails ? `\n    ${fails} FAILURE(S)` : "");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
