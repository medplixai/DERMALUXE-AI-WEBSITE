// The leads check of 2 Dec 2026 (owner: "cheyyi"):
//  1. Slots the AI agent held were confirmed by phone 4 times in 32. Of the
//     unconfirmed ones 18 of 28 did not come; every confirmed one did. They
//     now head the call list until confirmed, with a confirm button.
//  2. Those held for a later day were the ones that did not come: the agent
//     offers today's soonest free time first.
//  3. 19 of 26 unanswered leads were rung once and never again: "ettaledu"
//     comes back three hours later the same day, up to twice a day.
// Runs the dashboard's own call-list helpers.
const fs = require("fs");
const path = require("path");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const html = fs.readFileSync(path.join(__dirname, "..", "..", "staff.html"), "utf8");
const grab = (name) => { const m = html.match(new RegExp("function " + name + "\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}")); if (!m) throw new Error("no " + name); return m[0]; };
const H = 3600000, NOW = Date.now();
const state = { data: { appts: [] } };
const sandbox = new Function("state", "DAYMS", "isAcad", "istToday", "fmtAt",
  ["slotOf", "noAnsToday", "dayStartMs", "nightWaiting", "callWhy", "priority", "fuDue", "waitFor", "catOf", "catCompute", "catText"].map(grab).join("\n") +
  "\nreturn { slotOf, noAnsToday, callWhy, priority, dayStartMs };");
const F = sandbox(state, 86400000, () => false, () => new Date().toISOString().slice(0, 10), (t) => "T" + t);
const t0 = F.dayStartMs();

console.log("THE CALL LIST, 2 DEC\n");
console.log("  — an AI slot nobody confirmed —");
const lead = { phone: "9876500801", status: "contacted", ts: NOW - 5 * H, touched: NOW - 10 * 60000, lastCall: NOW - 10 * 60000, notes: [{ ts: NOW - 10 * 60000, text: "Call — ettaledu" }], outcome: "noanswer" };
state.data.appts = [{ ph: "9876500801", at: NOW + 20 * H, by: "AI agent", status: "booked", id: "a1" }];
is(F.callWhy(lead, false), "slot", "an unconfirmed AI slot is on the call list, even after a call today");
const other = { phone: "9876500802", status: "new", ts: NOW - 10 * 60000, grade: "A", score: 95, waiting: 600000 };
is(F.priority(lead).s > F.priority(other).s, true, "and it comes above a fresh A-grade lead");
is(/🔴 Slot .* confirm call/.test(F.priority(lead).why.join(" ")), true, "the card says which slot to confirm");
state.data.appts[0].cf = true;
is(F.callWhy(lead, false), "", "once confirmed it leaves the list (called today, no answer three hours yet)");
state.data.appts = [{ ph: "9876500801", at: NOW + 20 * H, by: "hemasri", status: "booked" }];
is(!!F.slotOf(lead), false, "a slot the desk booked on the phone is not asked again");
state.data.appts = [{ ph: "9876500801", at: NOW - H, by: "AI agent", status: "booked" }];
is(!!F.slotOf(lead), false, "a slot already past is the Appointments screen's business");
state.data.appts = [];

console.log("\n  — ettaledu, again the same day —");
const rung = (hAgo, n) => ({ phone: "9876500803", status: "contacted", ts: NOW - 30 * H, outcome: "noanswer", lastCall: NOW - hAgo * H, touched: NOW - hAgo * H,
  notes: Array.from({ length: n }, (_, i) => ({ ts: NOW - (hAgo + i) * H, text: "Call — ettaledu" })) });
const hour = new Date().getHours(), early = NOW - t0 >= 3.2 * H && hour < 20;
if (early) {
  is(F.callWhy(rung(3.1, 1), false), "retry", "rung once today with no answer: back on the list three hours later");
  is(F.callWhy(rung(1, 1), false), "", "but not an hour later");
} else console.log("  (skipped the same-day checks: too early or too late in the day to test them)");
is(F.callWhy(Object.assign(rung(3.1, 2), { notes: [{ ts: t0 + 60000, text: "Call — ettaledu" }, { ts: t0 + 120000, text: "Call — ettaledu" }], lastCall: Math.max(t0 + 120000, NOW - 3.1 * H) }), false), "", "after two unanswered calls in a day, tomorrow");
is(F.priority(Object.assign(rung(30, 1), { score: 50 })).s > F.priority({ phone: "1", status: "contacted", ts: NOW - 30 * H, score: 50 }).s, true, "an unanswered lead now ranks above an ordinary one");

console.log("\n  — wired —");
is(/data-act="lead-slot-ok"/.test(html) && /el\.dataset\.act === "lead-slot-ok"/.test(html), true, "the confirm button on the lead card has its handler");
const wa = fs.readFileSync(path.join(process.env.DL_API || path.join(__dirname, "..", "..", "api"), "whatsapp.js"), "utf8");
is(/one-hour slots ONLY: morning 10–11 AM, 11 AM–12 PM, 12–1 PM, 1–2 PM; evening 5–6 PM, 6–7 PM, 7–8 PM, 8–9 PM/.test(wa) && /the PATIENT chooses one of these slots/.test(wa) && /MORNING slots first/.test(wa) && /never twice, never as pressure/.test(wa), true, "the agent offers the doctor's hour slots, mornings first, and the patient chooses (3 Dec)");
{
  const { parseSlot } = require(path.join(process.env.DL_API || path.join(__dirname, "..", "..", "api"), "_slotparse.js"));
  const at9 = Date.parse("2026-12-03T09:00:00+05:30");
  is(["Repu 10–11 AM", "Repu 11 AM–12 PM", "Ivala 12–1 PM", "Repu 1–2 PM", "Ivala 5–6 PM", "Sat 8–9 PM", "Repu 11:00 AM"].map((x) => parseSlot(x, at9)),
    ["2026-12-04 10:00", "2026-12-04 11:00", "2026-12-03 12:00", "2026-12-04 13:00", "2026-12-03 17:00", "2026-12-05 20:00", "2026-12-04 11:00"], "a slot window is read as the hour it starts — \"10–11 AM\" is 10 AM, not 11");
}

console.log("\n  — an open screen keeps up —");
{
  const m = html.match(/function autoRefresh\(\) \{[\s\S]*?\n    \}/)[0];
  const run = (o) => { let loads = 0; const doc = { hidden: !!o.hidden, activeElement: o.focus ? { tagName: o.focus } : null, querySelector: () => (o.sheet ? {} : null) };
    const f = new Function("tok", "locked", "document", "state", "navigator", "flushQueue", "load", "window", "$", "loadDash", m + "; autoRefresh();");
    f(o.tok === undefined ? "t" : o.tok, !!o.locked, doc, { data: { cachedAt: NOW - (o.age || 10) * 60000 } }, { onLine: true },
      () => ({ then: (fn) => { fn(); return { then: () => ({ then: () => ({ catch: () => {} }) }) }; } }), () => { loads++; }, { scrollY: 0, scrollTo() {} }, () => null, () => {});
    return loads; };
  is(run({}), 1, "data ten minutes old on an open screen reloads by itself");
  is(run({ age: 1 }), 0, "data a minute old is left alone");
  is([run({ focus: "TEXTAREA" }), run({ focus: "INPUT" }), run({ sheet: true })], [0, 0, 0], "never while somebody is typing a note or has a sheet open");
  is([run({ hidden: true }), run({ locked: true })], [0, 0], "nor on a hidden or locked screen");
  is(/setInterval\(autoRefresh, 3 \* 60 \* 1000\)/.test(html), true, "every three minutes");
}

console.log("\n  — the leads tile —");
is(/\$\("sToday"\)\.textContent = todayAll;/.test(html) && /<span>Ivala leads<\/span>/.test(html) && /inka call cheyyali<\/b>/.test(html), true, "\"Ivala leads\" shows everyone who wrote today, with how many still wait under it (2 Dec: it said 0 over eight leads)");

console.log("\n  — desk PDF 2 Dec —");
is(/if \(seg === "today"\) return todayAny\(l, t00\.getTime\(\)\)/.test(html) && /function todayAny\(l, t0\) \{ return \(l\.ts \|\| 0\) >= t0 && !!l\.phone; \}/.test(html), true, "tapping \"Ivala leads\" lists everyone who wrote today, called or not, clinic or academy");
is(/people\.filter\(function \(l\) \{ return todayAny\(l, t00\.getTime\(\)\); \}\)\.length/.test(html), true, "and the Ee roju chip counts the same people as the tile");
is(/id="q" type="search"[^>]*readonly onfocus="this\.removeAttribute\('readonly'\)"/.test(html), true, "the browser cannot fill the search box with the owner's number");
is(/OUT_WHERE\[o\]/.test(html) && /noanswer: "Not answering lo; 3 gantala tarvata malli Ippude call lo vastundi"/.test(html), true, "after a call result, the desk is told which list the lead went to");

// A transplant enquiry goes up the call list (owner, 3 Dec 2026).
const htL = { ts: NOW - H, status: "new", concern: "Hair transplant", score: 50 }, acL = { ts: NOW - H, status: "new", concern: "Acne", score: 50 };
is(F.priority(htL).s - F.priority(acL).s, 40, "a hair transplant lead ranks 40 above the same acne lead");
is(F.priority(htL).why.some((w) => /HT · ₹60k/.test(w)), true, "and the desk is told why");
is(F.priority(Object.assign({}, htL, { status: "visited" })).why.some((w) => /HT/.test(w)), false, "not once they have come in");

console.log(fails ? `\n${fails} FAILURE(S)` : "\nthe slots get their call");
process.exit(fails ? 1 : 0);
