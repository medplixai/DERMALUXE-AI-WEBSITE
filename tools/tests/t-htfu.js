// Following up hair transplant enquiries (owner, 3 Dec 2026, "cheyyi"):
// 56 asked in a month, 4 came in, and all 56 chats ended on our message.
// A transplant enquiry now gets a day-3 line about the transplant, stays on
// the ladder to day 7 whatever its grade, and — once, on 3 January — hears
// that the package ends on the 6th. Mostly this checks who does NOT.
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const realNow = Date.now;
const fu = require(path.join(API, "_htfu.js"));
const followup = h.load("cron-followup");
const run = () => h.call(followup, { key: "local-admin" });
const cfg = { kind: "pg" };
const H = 3600000;
const lead = (o) => h.run(["LPUSH", "dl_leads", JSON.stringify(Object.assign({ type: "whatsapp", heat: "warm", name: "Ravi" }, o))]);
const tpl = (ph) => h.sent.filter((s) => s[0] === "tpl" && s[1] === ph);
const line = (ph) => String(((tpl(ph)[0] || [])[3] || [])[1] || "");
const reset = () => { for (const k of ["dl_leads", "dl_status", "appt:q", "optout"]) h.run(["DEL", k]); h.sent.length = 0; };
const grade = (ph, g) => h.run(["SET", `qual:${ph}`, JSON.stringify({ grade: g })]);

(async () => {
  console.log("  — who counts as a transplant enquiry —");
  is([fu.isHtLead({ concern: "Hair transplant" }), fu.isHtLead({ concern: "hair fall · hair transplant / baldness" }), fu.isHtLead({ concern: "Acne" })], [true, true, false], "a transplant or baldness concern is, acne is not");
  is(/\n/.test(fu.day3Line(Date.parse("2026-12-03T12:00:00+05:30"))), false, "the day-3 line has no newline (Meta refuses one in a template, 132018)");
  is(/₹59,999[\s\S]*6 January[\s\S]*HT date/.test(fu.day3Line(Date.parse("2026-12-03T12:00:00+05:30"))), true, "it names the package, its end, and booking the date at the assessment");
  is(/HAIR TRANSPLANT/.test(fu.nudgeNote(Date.parse("2026-12-03T12:00:00+05:30"))), true, "an in-window nudge is told it is a transplant chat");
  const re = require("fs").readFileSync(path.join(API, "_reengage.js"), "utf8");
  is(/htfu\.isHtChat\([\s\S]*htfu\.nudgeNote\(\)/.test(re), true, "and the nudge job asks for that note");

  console.log("\n  — day 3 —");
  reset();
  let now = Date.parse("2026-12-03T11:45:00+05:30"); Date.now = () => now;
  lead({ ts: now - 72 * H, phone: "9876505001", concern: "Hair transplant" });
  lead({ ts: now - 72 * H, phone: "9876505002", concern: "Acne" });
  await run();
  is(/₹59,999/.test(line("9876505001")), true, "a transplant enquiry hears about the transplant on day 3");
  is(/Acne/.test(line("9876505002")) && !/59,999/.test(line("9876505002")), true, "an acne enquiry gets its own line, no transplant price");

  console.log("\n  — day 7, grade C —");
  reset();
  lead({ ts: now - 168 * H, phone: "9876505003", concern: "Hair transplant" });
  lead({ ts: now - 168 * H, phone: "9876505004", concern: "Acne" });
  lead({ ts: now - 168 * H, phone: "9876505005", concern: "Hair transplant" });
  grade("9876505003", "C"); grade("9876505004", "C"); grade("9876505005", "D");
  await run();
  is(tpl("9876505003").length, 1, "a grade-C transplant enquiry still gets its day-7 check-in");
  is(tpl("9876505004").length, 0, "a grade-C acne enquiry does not, as before");
  is(tpl("9876505005").length, 0, "grade D gets nothing, transplant or not");

  console.log("\n  — 3 January: the package ends on the 6th —");
  reset();
  now = Date.parse("2027-01-03T11:45:00+05:30");
  for (const [ph, c] of [["9876505011", "Hair transplant"], ["9876505012", "Hair transplant"], ["9876505013", "Hair transplant"], ["9876505014", "Hair transplant"], ["9876505015", "Acne"], ["9876505016", "Hair transplant"]]) lead({ ts: now - 10 * 86400000, phone: ph, concern: c });
  lead({ ts: now - 60 * 86400000, phone: "9876505017", concern: "Hair transplant" });
  h.run(["SADD", "optout", "9876505012"]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876505013", at: now + 20 * H, name: "Ravi" })]);
  h.run(["HSET", "dl_status", `${now - 10 * 86400000}|9876505014`, "visited"]);
  grade("9876505016", "D");
  const rules = { leaveAlone: (l, ph) => ph === "9876505012" || ph === "9876505013" || ph === "9876505014", gradeOf: async (ph) => (ph === "9876505016" ? "D" : "C") };
  const r = await fu.endNote(cfg, Object.assign({ now }, rules));
  is(r.sent, 1, "one person gets it");
  is(/6 January tho aipothundi/.test(line("9876505011")), true, "the one who asked and has not booked: " + line("9876505011").slice(0, 70));
  is([..."2345"].map((d) => tpl("987650501" + d).length), [0, 0, 0, 0], "not the opted-out, the booked, the visited, or an acne enquiry");
  is([tpl("9876505016").length, tpl("9876505017").length], [0, 0], "nor grade D, nor someone who asked two months ago");
  h.sent.length = 0;
  is((await fu.endNote(cfg, Object.assign({ now: now + H }, rules))).sent, 0, "an hour later it does not go again");
  is((await fu.endNote(cfg, { now: Date.parse("2027-01-02T11:45:00+05:30") })).sent + (await fu.endNote(cfg, { now: Date.parse("2027-01-03T18:00:00+05:30") })).sent, 0, "not the day before, not in the evening");
  is([fu.day3Line(Date.parse("2027-01-08T12:00:00+05:30")), fu.nudgeNote(Date.parse("2027-01-08T12:00:00+05:30"))], ["", ""], "after the package, no transplant line anywhere");

  console.log("\n  — the follow-up job runs it —");
  reset();
  lead({ ts: now - 5 * 86400000, phone: "9876505021", concern: "Hair transplant" });
  const out = await run();
  is(out.body && out.body.htEnd && out.body.htEnd.sent, 1, "the 11 AM run on 3 January sends it");

  Date.now = realNow;
  console.log(fails ? `\n${fails} FAILURE(S)` : "\nall good");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
