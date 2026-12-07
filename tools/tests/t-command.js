// The owner's dashboard (owner, 2 Dec 2026: "em vachhayi em cheyyali — full
// dashboard"). Runs the real builder against the in-memory store with a
// clinic's worth of invented leads, slots, ad chats and bills.
process.env.ADMIN_PHONES = "9010427777";
const h = require("./harness.js");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const H = 3600000, D = 86400000, NOW = Date.now();
const istDay = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ts));
const t0 = Date.parse(istDay(NOW) + "T00:00:00+05:30");

(async () => {
  console.log("THE OWNER'S DASHBOARD\n");
  const cfg = { kind: "pg" };
  const lead = (ph, ts, extra) => h.run(["LPUSH", "dl_leads", JSON.stringify(Object.assign({ ts, phone: ph, name: "P" + ph.slice(-3), concern: "Hair fall", type: "whatsapp" }, extra || {}))]);
  const key = (ph, ts) => `${ts}|${ph}`;
  // Today: three leads, two from ads; one untouched for two hours.
  const a1 = Math.min(NOW - 2 * H, t0 + 60000), a2 = Math.min(NOW - 30 * 60000, t0 + 120000), a3 = Math.min(NOW - 10 * 60000, t0 + 180000);
  lead("9876501001", a1); lead("9876501002", a2); lead("9876501003", a3);
  h.run(["SET", "ad:ref:9876501001", JSON.stringify({ ad: "111", src: "ad", body: "Shaving. Waxing. Repeat.", ts: a1 })]);
  h.run(["SET", "ad:ref:9876501002", JSON.stringify({ ad: "111", src: "ad", body: "Shaving. Waxing. Repeat.", ts: a2 })]);
  // A quiet "Hi" row is not a lead.
  lead("9876501004", a3, { low: true });
  // Last week: six people, all from the coconut-oil ad; two got AI slots.
  for (let i = 0; i < 6; i++) {
    const ph = "98765020" + String(i).padStart(2, "0"), ts = t0 - (2 + i % 5) * D + 3 * H;
    lead(ph, ts);
    h.run(["SET", `ad:ref:${ph}`, JSON.stringify({ ad: "222", src: "ad", body: "Coconut oil does not stop hair fall", ts })]);
  }
  h.run(["HSET", "dl_notes", key("9876502002", t0 - 4 * D + 3 * H), JSON.stringify([{ ts: t0 - 4 * D + 4 * H, by: "desk", text: "Call — ettaledu" }])]);
  h.run(["HSET", "dl_status", key("9876502002", t0 - 4 * D + 3 * H), "contacted"]);
  h.run(["HSET", "dl_outcome", key("9876502002", t0 - 4 * D + 3 * H), "noanswer"]);
  // Agent slots in the last three weeks: confirmed ones came, unconfirmed mostly did not.
  const doneRow = (ph, at, o) => h.run(["LPUSH", "appt:done", JSON.stringify(Object.assign({ ph, at, ts: at - 20 * H, by: "AI agent", name: "D" + ph.slice(-2) }, o))]);
  doneRow("9876502000", t0 - 1 * D, { cf: true, status: "done" });   // booked the morning after the ad chat
  doneRow("9876502001", t0 - 3 * D, { status: "noshow", ns: 1 });
  for (let i = 0; i < 5; i++) doneRow("98765030" + i + "0", t0 - (4 + i) * D, { status: i ? "noshow" : "done", ns: i ? 1 : 0 });
  // Upcoming: one AI slot nobody confirmed, one the desk booked.
  h.run(["LPUSH", "appt:q", JSON.stringify({ ph: "9876501002", at: NOW + 20 * H, ts: NOW - 20 * 60000, by: "AI agent", status: "booked", name: "Ravi" })]);
  h.run(["LPUSH", "appt:q", JSON.stringify({ ph: "9876501003", at: NOW + 5 * H, ts: NOW - 5 * 60000, by: "hemasri", status: "booked", name: "Desk" })]);
  // One slot an hour past that nobody marked.
  h.run(["LPUSH", "appt:q", JSON.stringify({ ph: "9876502004", at: NOW - 3 * H, ts: NOW - 30 * H, by: "AI agent", status: "booked", name: "Past" })]);
  h.run(["SET", "health:last", String(NOW - 10 * 60000)]);
  h.run(["SET", "ad:last", String(NOW - 20 * 60000)]);

  const C = h.load("_command");
  const out = await C.build(cfg, NOW);

  console.log("  — what came in —");
  is([out.today.leads, out.today.adLeads], [4, 2], "today: four people wrote (the quiet \"Hi\" too, as the Leads tile counts them), two from ads");
  is(out.trend.length, 14, "fourteen days of trend");

  console.log("\n  — what to do —");
  const t = Object.fromEntries(out.todo.map((x) => [x.key, x]));
  is(t.confirm && t.confirm.n, 1, "one AI slot waiting for its confirm call (the desk's own booking is not on it)");
  is(/Confirm chesinavi 100% vacharu, cheyyanivi 17% matrame/.test(t.confirm.why), true, "and it says why, from the clinic's own record: confirmed 1 of 1 came, unconfirmed 1 of 6");
  is(t.waiting && t.waiting.list.some((x) => /P001/.test(x)), true, "the lead nobody has touched since this morning is listed");
  is(t.waiting && t.waiting.list.some((x) => /P003 · 5 rojulu/.test(x)), true, "and one left alone for five days is still listed, not dropped after a day (7 Dec)");
  is(t.waiting && /P003/.test(t.waiting.list[0]), true, "the one waiting longest comes first");
  is(t.unmarked && t.unmarked.n, 1, "the slot three hours past that nobody marked");
  is(t.retry && t.retry.n, 1, "the lead who did not pick up, to try again");
  is(out.todo[0].key, "confirm", "the confirm calls come first: they cost the most to leave");
  is(out.todo.findIndex((x) => x.key === "confirm") < out.todo.findIndex((x) => x.key === "retry"), true, "however many no-answers there are, the confirm calls stay above them");

  console.log("\n  — where it leaks —");
  is(out.confirmEffect, { confirmed: 1, confirmedCame: 1, unconfirmed: 6, unconfirmedCame: 1 }, "agent slots of three weeks, by whether the desk called");
  is(!!out.funnel.leak, true, "the funnel names its weakest step");
  is(out.say.some((s) => /AI slots: confirm call chesinavi 1\/1 vacharu, cheyyanivi 1\/6/.test(s.text)), true, "and says it in a sentence");

  console.log("\n  — ads —");
  const shave = out.ads.find((a) => a.ad === "111"), coco = out.ads.find((a) => a.ad === "222");
  is([shave.chats, shave.slot], [2, 1], "per ad: chats and slots");
  is([coco.chats, coco.came], [6, 1], "the coconut-oil ad: six chats, one came");
  is(out.sources[0].src, "Ads", "the week's leads by where they came from");
  // The same post boosted twice is one row; a slot booked before the ad chat is not the ad's.
  h.run(["SET", "ad:ref:9876502010", JSON.stringify({ ad: "333", src: "ad", body: "Coconut oil does not stop hair fall", ts: t0 - 2 * D })]);
  h.run(["LPUSH", "appt:done", JSON.stringify({ ph: "9876502010", at: t0 - 6 * D, ts: t0 - 7 * D, by: "AI agent", status: "done" })]);
  const o2 = await C.build(cfg, NOW);
  const cc = o2.ads.filter((a) => /coconut/i.test(a.name));
  is([cc.length, cc[0].chats, cc[0].came], [1, 7, 1], "two boosts of one post are one row, and a visit from before the ad chat is not the ad's");

  console.log("\n  — the machinery —");
  is(out.health.map((x) => x.level), ["ok", "ok", "ok"], "AI agent, ads and the hourly job all running");
  h.run(["SET", "ai:down", String(NOW)]);
  const down = await C.build(cfg, NOW);
  is([down.health[0].level, down.todo[0].key], ["bad", "health"], "the AI agent down goes to the very top");

  console.log("\n  — who may see it —");
  const ins = h.load("insights");
  h.as(["reports.view"], { name: "Manager", phone: "9876509998", role: "manager" });
  const r = await h.call(ins, { a: "command", fresh: "1" }, {});
  is([r.code, r.body.money, !!r.body.todo], [200, null, true], "a manager sees the dashboard without the money");
  h.as(["leads.view"], { name: "Desk", phone: "9876509997", role: "reception" });
  is((await h.call(ins, { a: "command" }, {})).code, 403, "the desk without reports does not see it");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nthe owner sees what came and what to do");
  process.exit(fails ? 1 : 0);
})();
