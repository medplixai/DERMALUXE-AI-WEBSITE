// 11 Dec 2026, "anni cheyyi": the agent names today's free slot first, and the
// owner gets a late-morning note of what is still waiting.
const path = require("path");
process.env.ADMIN_PHONES = "9010427777";
const h = require("./harness.js");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const cfg = { kind: "pg" };
const wa = h.load("whatsapp");
const morning = h.load("_morning");
const T = (s) => Date.parse(s + ":00+05:30");           // Eluru time

(async () => {
  console.log("  — today's soonest slot —");
  const S = wa.soonestToday;
  is(S(T("2026-12-11T08:00"), {}, 4, []), "10–11 AM", "early morning: the first morning slot");
  is(S(T("2026-12-11T12:30"), {}, 4, []), "5–6 PM", "after noon: the first evening slot, an hour's notice kept");
  is(S(T("2026-12-11T16:30"), { "Dec 11, 6–7 PM": 4 }, 4, []), "7–8 PM", "a full slot is skipped");
  is(S(T("2026-12-11T09:00"), {}, 4, [{ from: T("2026-12-11T00:00"), to: T("2026-12-11T23:00") }]), "", "doctor on leave: none");
  is(S(T("2026-12-11T20:30"), {}, 4, []), "", "late evening: none left");
  is(S(T("2026-12-13T09:00"), {}, 4, []), "", "Sunday: none");

  console.log("\n  — not for someone too far to come today —");
  const near = await wa.apptCtx(cfg, "9876500091", "Denduluru"), far = await wa.apptCtx(cfg, "9876500092", "Nandyal");
  is([/about \d+ km away/.test(far), /TODAY HAS A FREE SLOT/.test(far)], [true, false], "Nandyal: ask which day, today is not offered");
  is(/km away/.test(near), false, "Denduluru is not told it is far");

  console.log("\n  — the late-morning note —");
  const now = T("2026-12-11T10:45");
  const appt = (k, o) => h.run(["LPUSH", k, JSON.stringify(o)]);
  appt("appt:q", { ph: "9876500001", name: "Anil", at: T("2026-12-11T17:00"), by: "AI agent" });
  appt("appt:q", { ph: "9876500002", name: "Bhanu", at: T("2026-12-11T18:00"), by: "AI agent", cf: true });
  appt("appt:q", { ph: "9876500003", name: "Chitra", at: T("2026-12-12T11:00"), by: "AI agent" });
  appt("appt:done", { ph: "9876500004", name: "Devi", at: T("2026-12-10T11:00"), by: "hemasri", status: "done" });
  appt("appt:done", { ph: "9876500005", name: "Eswar", at: T("2026-12-10T12:00"), by: "AI agent", status: "noshow" });
  appt("appt:done", { ph: "9876500006", name: "Farid", at: T("2026-12-11T12:00"), by: "AI agent", status: "cancelled" });
  const lead = (ph, name, when, extra) => h.run(["LPUSH", "dl_leads", JSON.stringify(Object.assign({ ts: T(when), phone: ph, name, concern: "Hair fall" }, extra || {}))]);
  lead("9876500011", "Gopi", "2026-12-10T22:15");
  lead("9876500012", "Hari", "2026-12-11T06:30");
  lead("9876500013", "Indu", "2026-12-10T15:00");                    // yesterday afternoon
  lead("9876500014", "Jaya", "2026-12-11T07:00", { concern: "Academy course enquiry" });
  h.run(["HSET", "dl_status_ts", `${T("2026-12-11T06:30")}|9876500012`, "1"]);
  h.run(["HSET", "dl_status", `${T("2026-12-11T06:30")}|9876500012`, "contacted"]);
  const r = await morning.build(cfg, now);
  is([r.today, r.unrung], [2, 1], "today's appointments, and the one AI slot nobody has rung");
  is([r.night, r.waiting], [2, 1], "two night enquiries, one still untouched; afternoon and academy left out");
  is(/Anil/.test(r.body) && /Gopi/.test(r.body), true, "they are named");
  is(/Repati AI slots, confirm call avvanivi: \*1\*/.test(r.body), true, "tomorrow's unrung slot is counted");
  is(/vacharu 1, raaledu 1/.test(r.body), true, "yesterday: who came");
  is(await morning.build(cfg, T("2026-12-13T10:45")), null, "nothing on a Sunday");

  h.sent.length = 0;
  await morning.send(cfg, now); await morning.send(cfg, now);
  const got = h.sent.filter((s) => /summary/.test(JSON.stringify(s)));
  is([got.length, String(got[0] && got[0][1])], [1, "9010427777"], "sent once a day, to the owner");

  console.log("\n  — night enquiries on the call list —");
  const html = require("fs").readFileSync(path.resolve("staff.html"), "utf8");
  const src = html.match(/function nightWaiting\(l\) \{[\s\S]*?\n    \}/)[0];
  const at = (nowStr) => {                                // the screen's clock set to `nowStr`
    const now = new Date(nowStr).getTime();
    const D = class extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
    return new Function("Date", "DAYMS", "dayStartMs", src + "\nreturn nightWaiting;")(D, 86400000, () => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime());
  };
  const l = (s, o) => Object.assign({ ts: new Date(s).getTime(), status: "new" }, o || {});
  const fri = at("2026-12-11T10:00");
  is([fri(l("2026-12-10T22:00")), fri(l("2026-12-11T07:00")), fri(l("2026-12-10T18:00")), fri(l("2026-12-11T09:30"))], [true, true, false, false], "9 PM to 9 AM counts; the evening before and after opening do not");
  is(fri(l("2026-12-10T22:00", { lastCall: 1 })), false, "once rung it leaves");
  is(at("2026-12-11T14:00")(l("2026-12-10T22:00")), false, "after 1 PM the ordinary order returns");
  is(at("2026-12-14T10:00")(l("2026-12-13T11:00")), true, "Monday morning includes Sunday's");

  console.log("\n  — wired in —");
  const read = (f) => require("fs").readFileSync(path.resolve(f), "utf8");
  is(/istHour === 10\) morning = await require\("\.\/_morning\.js"\)\.send/.test(read("api/cron-followup.js")), true, "the 10:45 run sends it");
  is(/if \(!acad && nightWaiting\(l\)\) return "night";/.test(read("staff.html")), true, "night enquiries are on the call list");

  console.log(fails ? `\n    ${fails} FAILURE(S)` : "");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
