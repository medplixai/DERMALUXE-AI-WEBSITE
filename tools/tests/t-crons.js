// The hourly and ten-minute jobs that message patients on the clinic's
// behalf: lead follow-ups, appointment confirmations and reminders, the
// scheduled Instagram queue, broadcasts, and the morning report.
//
// Every one of these spends money (a paid template) or goodwill (a message
// nobody asked for). So the checks are mostly about who does NOT get a
// message: somebody who said STOP, somebody already booked, somebody the
// desk marked closed, somebody who got one yesterday. The clock is set by
// hand to the Eluru time each block runs at.
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const stub = (n, e) => { const p = path.join(API, n); require.cache[p] = { id: p, filename: p, loaded: true, exports: e }; };
const published = [];
let publishAnswer = { ok: true, link: "https://instagram.com/p/x" };
stub("_admin.js", {
  fmtIst: (ms) => new Date(ms + 19800000).toISOString().slice(11, 16),
  promoParams: (tpl, name, text) => [name, text],
  publishNow: async (cfg, it) => { published.push(it.imgId); return publishAnswer; },
});
let digestCalls = 0;
stub("_digest.js", { buildDigest: async () => { digestCalls++; return { body: "📊 Today", oneLine: "3 appts" }; } });
stub("_weekly.js", { buildWeekly: async () => ({ body: "📈 Week", oneLine: "wk" }) });
global.fetch = async () => ({ ok: true, json: async () => 0 });

// Eluru wall-clock → the real Date.now the jobs read.
//
// The day is pinned five days before the academy batch opens, not to the real
// today. The academy ladder stops itself once the batch has started
// (_acadfu.js: "batch started"), so a test that ran on the real calendar
// passed until 20 Oct 2026 and failed every day after — telling us the date
// had moved, not that anything was broken. Anchored to BATCH it stays true for
// whatever batch is configured.
const realNow = Date.now;
const docs = require(path.join(API, "_docs.js"));
const istMidnight = (ms) => { const d = new Date(ms + 19800000); d.setUTCHours(0, 0, 0, 0); return d.getTime() - 19800000; };
const day0 = istMidnight(docs.BATCH.startMs - 5 * 86400000);
const at = (hh, mm) => { const t = day0 + (hh * 60 + (mm || 0)) * 60000; Date.now = () => t; return t; };
const HOUR = 3600000;

// Pushes are collected like the WhatsApps: the harness stub has them switched
// off, and the "vacharu aa?" question to the desk is a push first.
const pushStub = require(path.join(API, "_push.js"));
pushStub.enabled = () => true;
pushStub.notifyCap = async (cfg, cap, m) => { h.sent.push(["push", cap, m]); return { ok: true, sent: 1 }; };
const pushes = (kind) => h.sent.filter((s) => s[0] === "push" && s[2] && s[2].data && s[2].data.kind === kind);

const followup = h.load("cron-followup"), post = h.load("cron-post"), digest = h.load("cron-digest");
const run = (mod) => h.call(mod, { key: "local-admin" });
const lead = (o) => h.run(["LPUSH", "dl_leads", JSON.stringify(Object.assign({ type: "whatsapp", heat: "warm" }, o))]);
const to = (ph) => h.sent.filter((s) => (s[0] === "wa" || s[0] === "tpl") && s[1] === ph);
const said = (ph) => String(((to(ph)[0] || [])[2]) || "");   // "" rather than a stack trace
process.env.LEAD_NOTIFY_PHONES = "9989325777";

(async () => {
  console.log("THE SCHEDULED JOBS\n");

  console.log("  — the 20-hour nudge, inside WhatsApp's free window —");
  let now = at(15, 45);
  lead({ ts: now - 20 * HOUR, name: "Asha", phone: "9876500701", concern: "Acne" });
  lead({ ts: now - 20 * HOUR, name: "Bindu", phone: "9876500702", concern: "Acne" });      // said STOP
  lead({ ts: now - 20 * HOUR, name: "Chitra", phone: "9876500703", concern: "Acne" });     // desk closed it
  lead({ ts: now - 20 * HOUR, name: "Divya", phone: "9876500704", concern: "Acne" });      // already booked
  lead({ ts: now - 20 * HOUR, name: "Eswar", phone: "9876500705", concern: "Academy course" });
  lead({ ts: now - 20 * HOUR, name: "Farah", phone: "9876500706", concern: "Acne", date: "Sat", slot: "5 PM" });
  lead({ ts: now - 30 * HOUR, name: "Gita", phone: "9876500707", concern: "Acne" });       // window already shut
  h.run(["SADD", "optout", "9876500702"]);
  h.run(["HSET", "dl_status", `${now - 20 * HOUR}|9876500703`, "closed"]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500704", at: now + 30 * HOUR, name: "Divya" })]);
  h.sent.length = 0;
  const f1 = await run(followup);
  is(f1.body.health, "ok", "the database answers its health check");
  is(to("9876500701").length, 1, "an enquiry that never booked gets one friendly nudge");
  is([to("9876500702").length, to("9876500703").length, to("9876500704").length], [0, 0, 0], "not somebody who said STOP, the desk closed, or who is already booked");
  // An academy enquiry used to get NOTHING from this job — held out of every
  // rung on the promise of a follow-up that did not exist. It now gets one
  // message: its own, from the academy ladder, never the consultation nudge.
  is(to("9876500705").length, 1, "an academy enquiry gets one message too — exactly one");
  is(/catalog/i.test(said("9876500705")), true, "and it is the academy ladder's: " + said("9876500705").slice(0, 60));
  is(/slot/i.test(said("9876500705")), false, "nobody is offered a doctor's slot for a course");
  is([to("9876500706").length, to("9876500707").length], [0, 0], "nor one with a slot, nor one whose free window has shut");
  h.sent.length = 0;
  await run(followup);
  is(to("9876500701").length, 0, "and the next hour, not again");

  console.log("\n  — day 3, a paid template (11:45) —");
  h.run(["DEL", "dl_leads"]); h.sent.length = 0;
  now = at(11, 45);
  lead({ ts: now - 70 * HOUR, name: "Hari Kumar", phone: "9876500711", concern: "Hair fall" });
  lead({ ts: now - 70 * HOUR, name: "Indu", phone: "9876500712", concern: "Hair fall" });
  lead({ ts: now - 70 * HOUR, name: "Job Seeker", phone: "9876500713", type: "job" });
  lead({ ts: now - 70 * HOUR, name: "Jaya", phone: "9876500714", concern: "ACADEMY — skin course" });
  h.run(["HSET", "dl_status", `${now - 70 * HOUR}|9876500712`, "visited"]);
  const f2 = await run(followup);
  is(f2.body.day3, 1, "one day-3 template goes out");
  is(((to("9876500711")[0] || [])[3] || [])[0], "Hari", "to the enquiry, by first name");
  is([to("9876500712").length, to("9876500713").length], [0, 0], "not to one the desk marked visited, or to a job applicant");
  is(to("9876500714").length, 1, "the academy enquiry gets the academy ladder's message instead");
  is(/Batch/.test(said("9876500714")), true, "which at three days names the batch and the seats: " + said("9876500714").slice(0, 70));
  is(f2.body.day3, 1, "and is still not counted as a day-3 consultation template");

  // Once the batch has opened there is nothing left to reserve, so the ladder
  // stops. This is the state the clinic is actually in from 20 Oct 2026, and
  // nothing covered it — the ladder going quiet looked the same as the ladder
  // being broken.
  console.log("\n  — the same enquiry, once the batch has opened —");
  h.sent.length = 0;
  Date.now = () => docs.BATCH.startMs + 11 * HOUR;   // 11 AM IST, well inside calling hours
  const f3 = await run(followup);
  is(to("9876500714").length, 0, "no academy message goes out after the batch has started");
  is(f3.body.acad && f3.body.acad.skipped, "batch started", "and the job says why, rather than going quiet");
  Date.now = () => now;

  console.log("\n  — the day before an appointment (6:15 PM) —");
  h.sent.length = 0;
  now = at(18, 15);
  const tomorrow5 = day0 + 24 * HOUR + 17 * HOUR;
  h.run(["DEL", "appt:q"]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500721", name: "Kala Devi", at: tomorrow5 })]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500722", name: "Latha", at: tomorrow5 + 24 * HOUR })]);
  await run(followup);
  is(to("9876500721").map((s) => s[2]), ["appointment_confirm"], "tomorrow's patient is asked to confirm");
  is(to("9876500722").length, 0, "the day after's is not asked yet");
  h.sent.length = 0;
  await run(followup);
  is(to("9876500721").length, 0, "and nobody is asked twice");

  console.log("\n  — the Instagram queue (every ten minutes) —");
  now = at(8, 32);
  h.run(["DEL", "adm:queue"]);
  const q = (o) => h.run(["RPUSH", "adm:queue", JSON.stringify(Object.assign({ by: "9010427777" }, o))]);
  q({ imgId: "i1", due: now - 60000 }); q({ imgId: "i2", due: now - 60000 }); q({ imgId: "i3", due: now - 60000 }); q({ imgId: "i4", due: now + HOUR });
  published.length = 0;
  const p1 = await run(post);
  is([p1.body.published, published], [2, ["i1", "i2"]], "at most two go out in one run, oldest first");
  is(h.run(["LRANGE", "adm:queue", "0", "-1"]).map((x) => JSON.parse(x).imgId), ["i3", "i4"], "the rest wait, and the future one is untouched");
  publishAnswer = { ok: false, transient: true, msg: "IG busy", creationId: "c9" };
  h.run(["DEL", "adm:lock:i3"]);
  await run(post);
  const retry = h.run(["LRANGE", "adm:queue", "0", "-1"]).map((x) => JSON.parse(x)).find((x) => x.imgId === "i3");
  is([retry.tries, retry.creationId], [1, "c9"], "Instagram being busy puts it back, resuming the same upload");
  publishAnswer = { ok: true };

  console.log("\n  — two hours before (the same job) —");
  h.run(["DEL", "appt:q"]); h.sent.length = 0;
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500731", name: "Mani", at: now + 100 * 60000 })]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500732", name: "Nila", at: now + 5 * 60000 })]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500733", name: "Oma", at: now - 61 * 60000 })]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500734", name: "Padma", at: now - 49 * HOUR })]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500735", name: "Quasar", at: now - 2 * HOUR, status: "noshow", ns: 1 })]);
  h.run(["RPUSH", "appt:q", JSON.stringify({ ph: "9876500736", name: "Arun", at: now - 4 * HOUR, status: "arrived" })]);
  await run(post); await run(post);
  is(to("9876500731").map((s) => s[2]), ["appointment_reminder"], "a patient two hours out is reminded — once, over two runs");
  is(to("9876500732").length, 0, "one who booked five minutes ago is not");

  // Until 9 Nov 2026 a slot was filed as a visit three hours after its time,
  // and 28 of 33 history rows had been filed that way with nobody saying who
  // came. Now the desk is ASKED, and the row waits on the day's list for the
  // answer; only after two days with no answer is it filed — as "unmarked".
  console.log("\n  — who actually came (the same job) —");
  const oma = h.run(["LRANGE", "appt:q", "0", "-1"]).map((x) => JSON.parse(x)).find((x) => x.ph === "9876500733");
  is([!!oma, oma && oma.ask > 0], [true, true], "an hour past the slot the row is still on the day's list, with the question on it");
  is(h.run(["LRANGE", "appt:done", "0", "-1"]).some((x) => JSON.parse(x).ph === "9876500733"), false, "it is NOT filed as a visit");
  const asked = pushes("arrived?");
  is([asked.length, asked[0] && asked[0][1], asked[0] && asked[0][2].data.ph, asked[0] && asked[0][2].tab], [1, "appts.edit", "9876500733", "appts"],
    "one push asks the desk 'vacharu aa?' — once, over two runs — on the Appts tab");
  is(h.sent.filter((s) => s[0] === "wa" && s[1] === "9989325777" && s[2].includes("9876500733")).length, 1, "and one team WhatsApp with the arrived/noshow reply commands");
  const padma = h.run(["LRANGE", "appt:done", "0", "-1"]).map((x) => JSON.parse(x)).find((x) => x.ph === "9876500734");
  is([!!padma, padma && padma.status, padma && padma.doneAt > 0], [true, "unmarked", true], "two days past with no answer, the row is filed as 'unmarked' — not as a visit");
  is(h.sent.some((s) => s[0] === "wa" && s[1] === "9989325777" && s[2].includes("9876500734")), false, "and nobody is asked about a slot two days old");
  is([pushes("arrived?").some((p) => p[2].data.ph === "9876500735"), h.sent.some((s) => s[0] === "wa" && s[2].includes("9876500735"))], [false, false],
    "a row already marked missed is not asked about");
  // The desk's one tap — "arrived" when the person walked in — is the visit
  // record the clinic actually keeps; it must never end up "unmarked".
  const arun = h.run(["LRANGE", "appt:done", "0", "-1"]).map((x) => JSON.parse(x)).find((x) => x.ph === "9876500736");
  is([!!arun, arun && arun.status, arun && arun.v, h.run(["LRANGE", "appt:q", "0", "-1"]).some((x) => JSON.parse(x).ph === "9876500736")], [true, "done", 1, false],
    "a row the desk marked 'arrived' is filed as a visit three hours after the slot — done, with the visit mark");
  is(pushes("arrived?").some((p) => p[2].data.ph === "9876500736"), false, "and nobody is asked whether a person the desk saw arrive came");

  console.log("\n  — a broadcast draining over hours —");
  h.sent.length = 0;
  for (const ph of ["9876500741", "9876500742", "9876500743"]) h.run(["LPUSH", "bc:q", JSON.stringify({ ph, name: "X", text: "Diwali offer" })]);
  h.run(["SET", "bc:meta", JSON.stringify({ total: 3, by: "9010427777" })]);
  h.run(["SADD", "optout", "9876500742"]);                 // replied STOP after it was queued
  const b = await run(post);
  is(b.body.bsent, 2, "the queue drains");
  is(to("9876500742").length, 0, "but not to somebody who said STOP after it was queued");
  is(h.run(["GET", "bc:meta"]), null, "and it still counts as finished");

  console.log("\n  — the morning report (9 AM) —");
  process.env.DIGEST_PHONES = "9010427777,9876500751";
  const n = require(path.join(API, "_notify.js"));
  const wo = n.windowOpen;
  n.windowOpen = async (cfg, ph) => ph === "9010427777";   // the window decides before anything is sent (19 Nov)
  h.sent.length = 0;
  now = at(9, 0);
  const d = await run(digest);
  n.windowOpen = wo;
  is([d.body.sent, d.body.pinged], [1, 1], "whoever's WhatsApp window is open gets the report; the other gets the template ping");
  is(to("9876500751").some((s) => s[0] === "tpl" && s[2] === "daily_digest_ping"), true, "which asks them to reply 'report'");
  is((await h.call(digest, { key: "guess" })).code, 401, "and nobody else can trigger it");

  // Vercel kills this function at maxDuration wherever it has got to, and on
  // 27 September it did. What made that a bug rather than a slow morning is
  // WHERE the jobs sit: the Claude work is in the middle, and the evening
  // report, the dues reminders and the hourly key sweep are below it. Killed
  // in the middle, none of those ever ran, and the only trace was one timeout
  // line. So: out of time, the expensive blocks are skipped by name and the
  // cheap tail still finishes.
  console.log("\n  — an hour that runs out of time —");
  const realFetch = global.fetch;
  let reaped = 0;
  global.fetch = async (url) => { if (/dl_kv_reap/.test(String(url))) reaped++; return { ok: true, json: async () => 7 }; };
  process.env.FOLLOWUP_BUDGET_MS = "1";            // the clock is already gone
  delete require.cache[path.join(API, "cron-followup.js")];
  const broke = h.load("cron-followup");
  now = at(8, 15);                                  // the hour the review runs
  // The review now runs in the first hour from 8 to noon with room (2 Dec);
  // an earlier run in this file may have done today's already.
  h.run(["DEL", "review:done:" + new Date(now + 19800000 - 86400000).toISOString().slice(0, 10)]);
  const late = await run(broke);
  process.env.FOLLOWUP_BUDGET_MS = "";
  global.fetch = realFetch;
  is(late.code, 200, "the job still finishes and answers");
  is(late.body.skipped.includes("review"), true, "the Opus review — the longest thing it does — is not started: " + JSON.stringify(late.body.skipped));
  is(["reengage", "recover", "backfill"].every((k) => late.body.skipped.includes(k)), true, "nor is any of the other Claude work");
  is(late.body.reviewed, 0, "so nothing claims to have been reviewed");
  is(h.run(["GET", "review:done:" + new Date(now + 19800000 - 86400000).toISOString().slice(0, 10)]), null,
    "and the once-a-day marker is NOT taken, so the next hour tries again instead of skipping the day");
  is(reaped, 1, "the key sweep at the very bottom still runs — that is the whole point");
  is(typeof late.body.ms, "number", "and the run says how long it took");

  Date.now = realNow;
  console.log(fails ? `\n${fails} FAILURE(S)` : "\nthe scheduled jobs behave");
  process.exit(fails ? 1 : 0);
})();
