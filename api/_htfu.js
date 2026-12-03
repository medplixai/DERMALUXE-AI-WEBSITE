// Following up hair transplant enquiries (owner, 3 Dec 2026: "hair
// transplantation ki baga focus cheyyali", then "cheyyi").
//
// In the month to 3 Dec, 56 people asked about a transplant on WhatsApp; 12
// were given a slot and 4 came in. Every one of those 56 chats ended on our
// message. The ordinary follow-ups treated them like any acne enquiry — a
// generic nudge, then a day-3 line, and a grade-C lead nothing after that —
// though one transplant is worth two hundred consultations.
//
// So a transplant enquiry gets three things the others do not:
//   * its in-window nudges talk about the transplant: the package, that the
//     scalp assessment is free and short, that the date can be booked at that
//     same visit (owner confirmed 3 Dec), and the details page;
//   * its day-3 line says the same, and it stays on the paid ladder to day 7
//     whatever its grade (D — not a patient, said stop — still gets nothing);
//   * once, a few days before the package ends, one line saying when it ends,
//     to the people who asked about it themselves and have not booked.
//
// Nothing here runs after the package: every function checks the date.
//
// KV: ntf:htend:<phone> — the end-of-package line went (60 days).
const guard = require("./_guard.js");
const GL = require("./_goal.js");

const HT_ENDS = Date.parse("2027-01-07T00:00:00+05:30");
// The reminder's day: Sunday 3 January 2027, three days before the end — far
// enough to come in for an assessment and book, close enough to be true.
const END_NOTE_DAY = "2027-01-03";
const PAGE = "www.dermaluxe.ai/hair-transplant-offer.html";
const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);

const running = (now) => (now || Date.now()) < HT_ENDS;
// A lead whose concern is the transplant or baldness. The WhatsApp agent
// writes "· hair transplant / baldness" onto the concern when the chat says so.
const isHtLead = (l) => !!l && GL.HT.test(String(l.concern || "") + " " + String(l.adHeadline || ""));
// A chat in which the patient themselves raised it.
const isHtChat = (msgs) => GL.HT.test((msgs || []).filter((m) => m && m.dir === "in").map((m) => m.text || "").join(" "));

// What the in-window nudge should carry for a transplant chat.
function nudgeNote(now) {
  if (!running(now)) return "";
  return ` This is a HAIR TRANSPLANT enquiry: pick the one thing that most helps them decide — that the scalp assessment is free and takes 15-20 minutes, that the transplant date can be booked at that same visit, or the package (₹59,999 all-inclusive, FUE surgery + medical expenses, up to 3,000 grafts, till 6 January) — and offer two slots for the assessment. If they asked the price and were not told, tell them the package now. You may add the page ${PAGE}. Never promise a result.`;
}

// The day-3 template line for a transplant lead. One line: a newline inside a
// template variable is refused by Meta (132018, 21 Nov).
function day3Line(now) {
  if (!running(now)) return "";
  return `Meeru hair transplant gurinchi adigaru kada — ₹59,999 all-inclusive FUE package (3,000 grafts varaku) 6 January varaku undi. Scalp assessment free, 15-20 nimishalu; nachithe HT date akkade book cheyochu. Slot kavalante reply cheyandi 😊 ${PAGE}`;   // free HT assessment: owner decision, data-owner="ht-offer-2026-11"
}
function endLine() {
  return `Meeru hair transplant gurinchi adigaru kada — ₹59,999 all-inclusive package 6 January tho aipothundi. Ee lopu free scalp assessment ki vachi, nachithe HT date book cheyochu. Slot kavalante reply cheyandi 🙏 ${PAGE}`;   // free HT assessment: owner decision, data-owner="ht-offer-2026-11"
}

// The end-of-package line, at most once per person, on END_NOTE_DAY between
// 11 AM and 1 PM Eluru time. `leaveAlone(l, ph)` and `gradeOf(ph)` are the
// follow-up job's own rules, passed in so they stay one copy.
async function endNote(cfg, opts) {
  const o = opts || {};
  const now = o.now || Date.now();
  const res = { sent: 0, due: 0 };
  if (!cfg || !running(now)) return res;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now));
  const hour = new Date(now + 330 * 60000).getUTCHours();
  if (day !== END_NOTE_DAY || hour < 11 || hour >= 13) return res;
  const notify = require("./_notify.js");
  const rows = await guard.kvCommand(cfg, ["LRANGE", "dl_leads", "0", "799"]).catch(() => ({}));
  const seen = new Set();
  const cap = o.cap || 30;
  for (const raw of ((rows && rows.result) || [])) {
    if (res.sent >= cap) break;
    const l = parse(raw, null);
    if (!l || l.type === "job" || !isHtLead(l)) continue;
    if (now - (Number(l.ts) || 0) > 45 * 86400000) continue;      // asked in the last six weeks
    const ph = ten(l.phone);
    if (ph.length !== 10 || seen.has(ph)) continue;
    seen.add(ph);
    if (o.leaveAlone && o.leaveAlone(l, ph)) continue;
    if (o.gradeOf && (await o.gradeOf(ph)) === "D") continue;
    res.due++;
    const nx = await guard.kvCommand(cfg, ["SET", `ntf:htend:${ph}`, "1", "NX", "EX", String(60 * 86400)]).catch(() => ({}));
    if (!nx || !nx.result) continue;
    const first = require("./_greet.js").greetName(l.name) || "friend";
    const out = await notify.sendWaTemplate(ph, "clinic_update", [first, endLine()]).catch(() => ({ ok: false }));
    if (out && out.ok) {
      res.sent++;
      await require("./_inbox.js").log(cfg, ph, { dir: "out", text: endLine(), by: "ai", via: "htend" }).catch(() => {});
    } else await guard.kvCommand(cfg, ["DEL", `ntf:htend:${ph}`]).catch(() => {});
  }
  return res;
}

module.exports = { isHtLead, isHtChat, nudgeNote, day3Line, endLine, endNote, running, END_NOTE_DAY, HT_ENDS };
