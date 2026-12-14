// The WhatsApp check of 15 Dec 2026 (owner: "cheyyi"): a reminder nothing will
// send, "we call today" on a Sunday, a slot blocked on a price question, and
// our own patient's medicine question treated as a new enquiry.
process.env.ADMIN_PHONES = "9010427777";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API || path.resolve("api");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const P = h.load("_promises");
const re = h.load("_reengage");
const SUN = Date.parse("2026-12-13T11:00:00+05:30"), MON = Date.parse("2026-12-14T11:00:00+05:30");

(async () => {
  console.log("  — promises nothing will keep —");
  const a = P.fix("Sure andi 🙏 Delivery tarvata meeku oka reminder message pampistanu, appudu plan cheddam. Jaagratha ga undandi.", MON);
  is([/reminder/.test(a.reply), /message cheyandi/.test(a.reply), /Jaagratha/.test(a.reply)], [false, true, true], "no reminder is promised");
  is(P.fix("Sare andi, mee appointment reminder mundu roju pampistam.", MON).cut, 0, "an appointment reminder is real and stays");
  const b = "Sorry andi. Mana team ivala meeku call chesi matladutundi.";
  is([/repu \(Monday\)/.test(P.fix(b, SUN).reply), P.fix(b, MON).cut], [true, 0], "on Sunday the call is for Monday");

  console.log("\n  — a price question blocks nothing —");
  is([P.priceOnly("How much andi hydra facial"), P.priceOnly("అంటే అసలు approximate ఎంత"), P.priceOnly("Ivala 5 pm ok, entha avutundi"), P.priceOnly("Saayantram")], [true, true, false, false], "only a bare price question");
  const u = P.unblock("Sare andi 🙏 ivala 5–6 PM slot nenu mee peru meeda block chestunnanu. Doctor chusi price cheptaru.");
  is([/block/.test(u), /Doctor chusi/.test(u), /\?/.test(u)], [false, true, true], "the blocking sentence goes and the time is asked");

  console.log("\n  — our own patient's medicine —");
  is([P.medicineQuestion("ee lotion ela vadali madam"), P.medicineQuestion("Serum eppudu apply cheyali"), P.medicineQuestion("Hair fall ki treatment kavali"), P.medicineQuestion("medicines matrame kavali")], [true, true, false, false], "how to use it, not an enquiry");
  const cfg = { kind: "pg" };
  h.run(["LPUSH", "appt:done", JSON.stringify({ ph: "9876508001", status: "done", at: MON })]);
  h.run(["LPUSH", "dl_leads", JSON.stringify({ ts: 5, phone: "9876508002" })]);
  h.run(["HSET", "dl_status", "5|9876508002", "visited"]);
  is([await P.existingPatient(cfg, "9876508001"), await P.existingPatient(cfg, "9876508002"), await P.existingPatient(cfg, "9876508003")], [true, true, false], "known from a visit done or a lead marked visited");
  h.sent.length = 0;
  await P.tellDoctor(cfg, "9876508001", "K", "ee lotion ela vadali");
  await P.tellDoctor(cfg, "9876508001", "K", "cheppandi");
  is(h.sent.filter((s) => s[1] === "9010427777" && /medicine gurinchi/.test(String(s[2]))).length, 1, "the owner is told, once");

  console.log("\n  — not nudged —");
  is(["Sorry andi i can't because of im a pragent", "Memu akkadi ralemu"].map((t) => re.DEFER.test(t)), [true, true], "cannot come, so left alone");
  is(["Repu vastanu", "6 nelala lopu"].map((t) => re.DEFER.test(t)), [false, false], "ordinary answers are not");
  console.log(fails ? `\n    ${fails} FAILURE(S)` : "");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
