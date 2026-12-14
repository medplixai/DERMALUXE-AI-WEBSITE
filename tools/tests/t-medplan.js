// Medicine reminders: asked once, sent only after a yes, never a medicine name.
process.env.ADMIN_PHONES = "9010427777";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API || path.resolve("api");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const med = h.load("_medplan");
const at = (d, t) => Date.parse(`2026-12-${d}T${t}:00+05:30`);
const PH = "9876543210";
const plan = { name: "Ravi", consultationId: "c1", visitDate: "2026-12-15", items: [{ name: "SECRET TABLET", slots: ["m", "n"], food: "before", days: 2 }, { slots: ["n"], days: 3 }] };
const out = () => h.sent.filter((x) => x[0] === "btn");
const cfg = {};

(async () => {
  console.log("  — asked once —");
  await med.save(cfg, PH, plan, at(15, "11:00"));
  is([out().length, out()[0][3]], [1, ["Gurthu cheyandi", "Reminder vaddu"]], "the offer goes with two buttons");
  is((await med.tick(cfg, at(15, "20:30"))).sent, 0, "nothing is sent before a yes");
  is(await med.reply(cfg, PH, "Naku doubt undi", at(15, "11:05")), null, "an ordinary message is left to the agent");
  is(/gurthu chesthamu/.test(await med.reply(cfg, PH, "gurthu cheyandi", at(15, "11:05"))), true, "yes starts them");

  console.log("  — the times —");
  is((await med.tick(cfg, at(15, "19:00"))).sent, 0, "not before the night slot");
  is((await med.tick(cfg, at(15, "20:15"))).sent, 1, "night, half an hour early for before-food");
  is((await med.tick(cfg, at(15, "20:30"))).sent, 0, "once only");
  is((await med.tick(cfg, at(16, "08:00"))).sent, 1, "next morning");
  is((await med.tick(cfg, at(16, "13:30"))).sent, 0, "nothing at noon");
  is((await med.tick(cfg, at(16, "23:00"))).sent, 0, "nothing at night hours");
  is(JSON.stringify(h.sent).includes("SECRET") || JSON.stringify(h.run(["GET", `med:${PH}`])).includes("SECRET"), false, "no medicine name is sent or kept");

  console.log("  — ending —");
  is(/Manchidi/.test(await med.reply(cfg, PH, "Vesukunnanu", at(16, "08:05"))), true, "taken is noted");
  await med.tick(cfg, at(18, "09:00"));
  is(h.run(["SMEMBERS", "med:list"]), [], "the plan ends with its last day");
  await med.save(cfg, PH, plan, at(15, "11:00"));
  await med.save(cfg, PH, Object.assign({}, plan, { items: [] }), at(15, "12:00"));
  is(h.run(["GET", `med:${PH}`]), null, "the doctor switching them off stops them");
  await med.save(cfg, PH, plan, at(15, "23:00"));
  const before = out().length;
  is((await med.tick(cfg, at(16, "08:00"))).asked, 1, "a late visit is asked in the morning");
  is(out().length, before + 1, "with one offer");
  await med.reply(cfg, PH, "Reminders aapandi", at(16, "09:00"));
  is(h.run(["GET", `med:${PH}`]), null, "stop means stop");
  console.log(fails ? `${fails} FAILURE(S)` : "medicine reminders behave");
})();
