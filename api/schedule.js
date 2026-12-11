// /api/schedule — the clinic's day.
//
// Appointments already existed, but only as {ph, name, at, concern} pushed
// into a list by the WhatsApp agent: no doctor, no room, no duration, no way
// to reschedule, and no way for one therapist to see just their own day.
//
// The list stays where it is — the agent and the reminder crons keep writing
// to `appt:q` and nothing had to change on their side. This file adds the
// fields those records were missing, edits them in place, and tells the
// patient when something moves.
//
// A record can now carry: id, mins, staff (phone) + staffName, room, status
// (booked | arrived | done | cancelled | noshow | unmarked) and a note.
// Records written by the agent have none of that and are treated as booked,
// unassigned. "unmarked" is the one status the desk never sets: it is what a
// row becomes 48 hours after its slot when nobody said whether the person
// came (9 Nov 2026: 28 of 33 history rows had been closed by a timer and
// nobody could say how many patients the clinic had actually seen).
const crypto = require("crypto");
const guard = require("./_guard.js");
const staff = require("./staff.js");
const notify = require("./_notify.js");

const Q = "appt:q", DONE = "appt:done";
const json = (res, code, body) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(code).json(body);
};
const digits10 = (s) => String(s || "").replace(/\D/g, "").slice(-10);
const clean = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const STATUS = ["booked", "arrived", "done", "cancelled", "noshow", "unmarked"];
// The statuses that no longer hold a chair: finished, missed, cancelled, or
// never marked at all. One list, so a slot count and a clash check agree.
const NOT_OCCUPYING = ["cancelled", "done", "noshow", "unmarked"];
const MIN = 60000;
// A fresh booking the desk has not rung yet. Opening week: the agent held 14
// slots, the queue had 5 waiting, and ONE confirm call was made (9 Nov).
const CONFIRM_AFTER_MIN = 45;

const istDay = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
const istTime = (ts) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ts));

// ---- the day, read as a plan instead of a list ------------------------------
// An empty Appointments screen used to say "Ee roju appointments ledu" and
// stop there. The clinic's problem on that morning is not that the list is
// empty — it is that nobody knows who should have been in it. So the day now
// carries: how full it is, which times are actually free, and who is worth
// ringing to fill them, from the records the clinic already keeps.
const DAY_MS = 86400000;
const OPEN_H = 9, CLOSE_H = 21, SLOT_MIN = 30;

// Every half hour the clinic is open that day, minus what is booked to
// capacity and minus the windows the team blocked out.
async function freeSlots(cfg, day, rows) {
  // Midday, not midnight: at 00:00 +05:30 the instant is still the previous
  // day in UTC, so getUTCDay() called a Monday a Sunday and closed the clinic.
  const d = new Date(day + "T12:00:00+05:30");
  if (d.getUTCDay() === 0) return { slots: 0, free: [], closed: true };   // Sunday
  const per = Math.max(1, Number(process.env.APPT_PER_SLOT || 2));
  const taken = {};
  for (const r of rows) {
    if (["cancelled", "noshow", "unmarked"].includes(r.status)) continue;
    taken[istTime(r.at)] = (taken[istTime(r.at)] || 0) + 1;
  }
  let blocks = [];
  try {
    const b = await guard.kvCommand(cfg, ["LRANGE", "blk:q", "0", "49"]).catch(() => ({}));
    blocks = ((b && b.result) || []).map((x) => parse(x, null)).filter((x) => x && x.from && x.to);
  } catch (e) {}
  const out = [];
  let slots = 0;
  const base = Date.parse(day + "T00:00:00+05:30");
  for (let m = OPEN_H * 60; m < CLOSE_H * 60; m += SLOT_MIN) {
    const at = base + m * 60000;
    slots++;
    if (at < Date.now()) continue;                                  // a time that has passed is not free
    if (blocks.some((x) => at >= x.from && at < x.to)) continue;
    if ((taken[istTime(at)] || 0) >= per) continue;
    out.push({ at, time: istTime(at) });
  }
  return { slots, per, free: out, closed: false };
}

// The next free times worth offering a patient: what is left of today (from
// an hour from now), then the next open days — at most three a day, two hours
// apart, so the list reads as a real choice rather than every half hour.
// Labels are what the agent reads back when one is tapped: "Ivala 6:30 PM",
// "Repu 11:00 AM", "Sat 4:00 PM".
async function nextFree(cfg, max) {
  const want = Math.max(1, Math.min(9, Number(max) || 6));
  const rows = (await readQ(cfg)).map((r) => r.a);
  const now = Date.now(), out = [];
  const today = istDay(now);
  for (let i = 0; i < 7 && out.length < want; i++) {
    const day = istDay(now + i * DAY_MS);
    const cap = await freeSlots(cfg, day, rows.filter((r) => istDay(r.at) === day));
    if (cap.closed) continue;
    let last = 0, n = 0;
    for (const f of cap.free) {
      if (f.at < now + 3600000 || f.at - last < 2 * 3600000) continue;
      const word = day === today ? "Ivala" : day === istDay(now + DAY_MS) ? "Repu" : new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short" }).format(new Date(f.at));
      out.push({ at: f.at, label: `${word} ${istTime(f.at).replace(/\s*([ap])m$/i, (m, x) => " " + x.toUpperCase() + "M")}` });
      last = f.at;
      if (++n >= 3 || out.length >= want) break;
    }
  }
  return out;
}

// Who the desk could ring to fill them, newest problem first. Each line says
// why this person and nothing more, so it can be acted on without thinking.
async function whoToBook(cfg, day) {
  const seen = new Set(), out = [];
  const add = (row) => {
    const ph = digits10(row.phone);
    if (ph.length !== 10 || seen.has(ph)) return;
    seen.add(ph); out.push(Object.assign({}, row, { phone: ph }));
  };
  const booked = new Set();
  try {
    const q = await guard.kvCommand(cfg, ["LRANGE", Q, "0", "299"]).catch(() => ({}));
    for (const s of ((q && q.result) || [])) { const a = parse(s, null); if (a && a.at > Date.now() - DAY_MS) booked.add(digits10(a.ph)); }
  } catch (e) {}
  // 1. a course of treatment that has stopped part way
  try {
    const rows = await require("./package.js").due(cfg, 3);
    for (const p of rows.slice(0, 6)) {
      if (booked.has(digits10(p.phone))) continue;
      add({ phone: p.phone, name: p.name, kind: "sitting", why: `${p.treatment} ${p.done + 1}/${p.total} sitting`, sub: p.overdueDays ? `${p.overdueDays} rojulu late` : "ippudu due", urgent: p.overdueDays > 7 });
    }
  } catch (e) { console.error("plan: sittings", e && e.message); }
  // 2. a treatment whose next time has come round
  try {
    const rows = await require("./_cycles.js").due(cfg);
    for (const c of rows.slice(0, 6)) {
      if (booked.has(c.phone)) continue;
      add({ phone: c.phone, name: c.name, kind: "cycle", why: `${c.treatment} malli cheyinchukovali`, sub: c.overdueDays ? `${c.overdueDays} rojulu late` : "ee vaaram due" });
    }
  } catch (e) { console.error("plan: cycles", e && e.message); }
  // 3. the hot enquiries nobody has booked
  try {
    const qualify = require("./_qualify.js");
    const r = await guard.kvCommand(cfg, ["LRANGE", "dl_leads", "0", "199"]).catch(() => ({}));
    const leads = ((r && r.result) || []).map((x) => parse(x, null)).filter((l) => l && l.ts > Date.now() - 21 * DAY_MS);
    // What the desk already heard from each of them, so nobody rings a
    // person who said "next week" yesterday as if for the first time. One
    // round trip for all four, and only the rows for these leads — the day
    // view waited on four whole tables one after another (8 Nov, "app speed").
    const lks = leads.map((l) => `${l.ts}|${digits10(l.phone) || l.src_id || ""}`);
    const pick = async (cmd) => {
      if (!lks.length) return {};
      const r = await guard.kvCommand(cfg, cmd.concat(lks)).catch(() => ({}));
      const a = (r && r.result) || [], o = {};
      lks.forEach((f, i) => { if (a[i] != null) o[f] = a[i]; });
      return o;
    };
    const [st, outc, fus, notesOf, grades, offR] = await Promise.all([pick(["HMGET", "dl_status"]), pick(["HMGET", "dl_outcome"]), pick(["HMGET", "dl_fu"]), pick(["HMGET", "dl_notes"]),
      qualify.forPhones(cfg, leads.map((l) => l.phone)), guard.kvCommand(cfg, ["SMEMBERS", "optout"]).catch(() => ({}))]);
    const SAID = { noanswer: "📵 Ettaledu", callback: "🔁 Malli call annaru", thinking: "🤔 Consultation kosam alochistunnaru", followup: "📅 Follow-up", notinterested: "🚫 Vaddannaru", notravel: "🚗 Raalemu annaru" };
    const off = new Set(((offR || {}).result) || []);
    for (const l of leads) {
      const ph = digits10(l.phone);
      const lk = `${l.ts}|${ph || l.src_id || ""}`;
      const status = st[lk] || "new";
      if (!["new", "contacted"].includes(status) || booked.has(ph) || off.has(ph)) continue;
      // The same rule the Leads screen uses: the grade when there is one, the
      // agent's hot flag until the qualifier has caught up — otherwise a lead
      // the desk wrote down two minutes ago is invisible here for an hour.
      const g = grades[ph];
      const worth = g ? (g.grade === "A" || g.grade === "B") : l.heat === "hot";
      if (!worth) continue;
      let last = null; try { last = (JSON.parse(notesOf[lk] || "[]") || [])[0] || null; } catch (e) {}
      const said = [status === "contacted" ? "Contacted" : "", SAID[outc[lk]] || "", fus[lk] ? "next " + fus[lk] : "", last ? `“${String(last.text || "").slice(0, 60)}” — ${last.by || ""}` : ""].filter(Boolean).join(" · ");
      add({ phone: ph, name: l.name || "", kind: "lead", why: `${g ? g.grade + " grade" : "hot"} · ${String(l.concern || "").slice(0, 28)}`, sub: (g && g.facts && g.facts.village) || "", said, urgent: g ? g.grade === "A" : true });
    }
  } catch (e) { console.error("plan: leads", e && e.message); }
  // 4. somebody who did not turn up and was never rebooked
  try {
    const dq = await guard.kvCommand(cfg, ["LRANGE", DONE, "0", "299"]).catch(() => ({}));
    const rows = ((dq && dq.result) || []).map((x) => parse(x, null)).filter(Boolean);
    const came = new Set(rows.filter((a) => !a.ns && a.status !== "noshow").map((a) => digits10(a.ph)));
    for (const a of rows) {
      if (!(a.ns || a.status === "noshow") || !a.at || a.at < Date.now() - 30 * DAY_MS) continue;
      const ph = digits10(a.ph);
      if (booked.has(ph) || came.has(ph)) continue;
      add({ phone: ph, name: a.name || "", kind: "noshow", why: "raaledu — malli book cheyyandi", sub: istDay(a.at) });
    }
  } catch (e) { console.error("plan: no-shows", e && e.message); }
  // 5. the people who asked to be told when a slot opens
  try {
    for (const w of await waitlist(cfg)) {
      add({ phone: w.ph, name: w.name, kind: "wait", why: "waitlist lo unnaru", sub: w.want || "" });
    }
  } catch (e) {}
  const order = { sitting: 0, lead: 1, cycle: 2, noshow: 3, wait: 4 };
  return out.sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0) || order[a.kind] - order[b.kind]).slice(0, 8);
}

// Up to n of them, evenly spaced over what is free.
function spread(list, n) {
  if (list.length <= n) return list;
  const out = [], step = (list.length - 1) / (n - 1);
  for (let i = 0; i < n; i++) out.push(list[Math.round(i * step)]);
  return out.filter((x, i, a2) => a2.indexOf(x) === i);
}

// What could go wrong with the ones that ARE booked.
// Only what the row does not already say. "confirm kaledu" and "doctor
// assign cheyyaledu" are on every row already; repeating them as warnings
// made three chips out of one fact and hid the one that matters.
// "2681 nimishalu" made the owner do the sum in his head (11 Nov, point 3).
// Say it the way the desk says it out loud: rojulu + gantalu, or gantalu +
// nimishalu — two units, because three do not fit on a chip. Floor, not
// round: 44 h 41 min is "1 roju 20 gantalu", not "2 rojulu".
function sinceWords(min) {
  const n = (v, one, many) => v + " " + (v === 1 ? one : many);
  if (min < 60) return n(min, "nimisham", "nimishalu");
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return n(h, "ganta", "gantalu") + (m ? " " + n(m, "nimisham", "nimishalu") : "");
  const d = Math.floor(h / 24), hh = h % 24;
  return n(d, "roju", "rojulu") + (hh ? " " + n(hh, "ganta", "gantalu") : "");
}
function riskOf(a, noShowsBy) {
  const out = [];
  const hrs = (a.at - Date.now()) / 3600000;
  // Booked three quarters of an hour ago and still nobody has rung: the
  // patient was told "team call chesi confirm chestundi", and when that call
  // does not come they do not come either (owner's diagnosis, 9 Nov).
  const sinceMin = a.ts ? Math.floor((Date.now() - a.ts) / MIN) : 0;
  if (a.status === "booked" && !a.cf && a.ts && sinceMin >= CONFIRM_AFTER_MIN) out.push(`confirm call pending — ${sinceWords(sinceMin)}`);
  if (a.status === "booked" && !a.cf && hrs > 0 && hrs < 24) out.push("konni gantallo — confirm cheyyandi");
  const n = noShowsBy[digits10(a.ph)] || 0;
  if (n) out.push(`mundu ${n} sari${n > 1 ? "lu" : ""} raaledu`);
  return out;
}

// Read the queue with the raw string kept, because editing a record means
// removing that exact string and pushing the new one.
async function readQ(cfg) {
  const r = await guard.kvCommand(cfg, ["LRANGE", Q, "0", "399"]).catch(() => ({}));
  const out = [];
  for (const raw of (r.result || [])) {
    const a = parse(raw, null);
    if (a && a.at) out.push({ raw, a });
  }
  return out;
}
const shape = (a) => ({
  id: a.id || "", ph: digits10(a.ph), name: a.name || a.label || "Patient", at: a.at,
  concern: a.concern || a.treatment || "",
  mins: Number(a.mins) > 0 ? Number(a.mins) : 30,
  staff: digits10(a.staff) || "", staffName: a.staffName || "",
  room: a.room || "", status: STATUS.includes(a.status) ? a.status : "booked",
  cf: !!a.cf, note: a.note || "", day: istDay(a.at), time: istTime(a.at),
  adv: Number(a.adv) || 0, lc: !!a.lc,
  pax: Number(a.pax) > 1 ? Number(a.pax) : 1, with: a.with || "",
  // When it was booked and by whom, and when the patient confirmed — the
  // desk asked for these dates beside every appointment (8 Nov, point 5).
  ts: Number(a.ts) || 0, by: a.by || "", cfAt: Number(a.cfAt) || 0,
  c1: !!a.c1,   // the day-before confirm template went out
  // Who confirmed and how (the patient over WhatsApp, or the desk after a
  // call), and when the cron asked the desk "vacharu aa?" for a slot that
  // has passed — so the screen can show the question instead of hiding the row.
  cfBy: a.cfBy || "", cfVia: a.cfVia || "", ask: Number(a.ask) || 0,
  // What the desk wrote after a confirm call (desk PDF 2 Dec, point 2).
  cnotes: Array.isArray(a.cnotes) ? a.cnotes.slice(-5) : [],
});

// Why a booking is still "confirm kaledu", in one line the receptionist can
// act on (desk PDF, 9 Nov, points 5 and 6): the row's own flags, plus the last
// thing the desk recorded against that number in the lead book.
// phones: only the numbers on the queue are worth reading notes for — the
// notes hash holds every lead's whole history and grows with the lead book.
async function deskByPhone(cfg, phones) {
  const out = {};
  const want = phones instanceof Set ? phones : null;
  const hashOf = async (k) => guard.hashOf((await guard.kvCommand(cfg, ["HGETALL", k]).catch(() => ({}))).result) || {};
  const [outcomes, statusTs, notes] = await Promise.all([hashOf("dl_outcome"), hashOf("dl_status_ts"), hashOf("dl_notes")]);
  const put = (k, f) => { const [ts, ph] = String(k).split("|"); if (!/^\d{10}$/.test(ph || "") || (want && !want.has(ph))) return; const d = out[ph] = out[ph] || {}; f(d, Number(ts) || 0, k); };
  // The outcome hash is keyed by the LEAD's time (when the person first
  // wrote), not by when the desk rang; the ringing time is dl_status_ts
  // under the same key. Comparing the lead's time to the booking hid every
  // call made after the agent booked (review, 9 Nov).
  for (const [k, v] of Object.entries(outcomes)) put(k, (d, keyTs, key) => { const at = Number(statusTs[key]) || keyTs; if (at >= (d.ots || 0)) { d.ots = at; d.outcome = v; } });
  for (const [k, v] of Object.entries(notes)) put(k, (d) => {
    let list = []; try { list = JSON.parse(v || "[]"); } catch (e) {}
    for (const n of list) if (n && /\bcall\b/i.test(String(n.text || "")) && Number(n.ts) > (d.lastCall || 0)) d.lastCall = Number(n.ts);
  });
  return out;
}
function cfWhyOf(a, desk) {
  if (a.cf || (a.status && a.status !== "booked")) return "";
  // The desk's own note on this slot, after the booking, says it best.
  const cn = Array.isArray(a.cnotes) && a.cnotes.length ? a.cnotes[a.cnotes.length - 1] : null;
  if (cn && (!a.ts || Number(cn.ts) >= Number(a.ts))) return `📝 ${cn.text} — ${String(cn.by || "").split(" ")[0]}, ${new Date(cn.ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}`;
  const d = (desk || {})[digits10(a.ph)] || {};
  const ageMin = a.ts ? Math.round((Date.now() - a.ts) / 60000) : null;
  const since = (m) => m >= 1440 ? `${Math.round(m / 1440)} rojulu` : m >= 60 ? `${Math.round(m / 60)} gantalu` : `${m} nimishalu`;
  // The desk's own record of this number comes first — it is what they did.
  // It has to be from after the booking; a row with no booking time (agent
  // rows written before 9 Nov) accepts only something from the last fortnight,
  // never a five-month-old "thinking" from an unrelated enquiry.
  const fresh = d.ots && (a.ts ? d.ots >= a.ts : Date.now() - d.ots < 14 * 86400000);
  if (fresh && d.outcome === "noanswer") return "📵 Call chesaru — ettaledu" + (a.c1 ? " · confirm message ki kuda reply ledu" : "");
  if (fresh && d.outcome === "callback") return "🔁 Malli call cheyyamannaru";
  if (fresh && d.outcome === "thinking") return "🤔 Alochistunnaru annaru";
  if (a.c1) return "📩 Confirm message vellindi, patient reply raaledu";
  if (d.lastCall && a.ts && d.lastCall > a.ts) return "📞 Call chesaru — confirm ani cheppaledu";
  if (ageMin === null) return "☎️ Inka confirm call cheyyaledu";
  return ageMin > 45 ? `☎️ Inka call cheyyaledu — book ayi ${since(ageMin)}` : "🆕 Ippude book ayindi — call cheyandi";
}

async function replace(cfg, rawOld, next) {
  await guard.kvCommand(cfg, ["LREM", Q, "1", rawOld]).catch(() => {});
  await guard.kvCommand(cfg, ["LPUSH", Q, JSON.stringify(next)]).catch(() => {});
}
async function findOne(cfg, id, ph, at) {
  const rows = await readQ(cfg);
  const wanted = String(id || "");
  for (const row of rows) {
    if (wanted && row.a.id === wanted) return row;
    // records the agent wrote have no id — match the person and the minute
    if (!wanted && ph && at && digits10(row.a.ph) === digits10(ph) && Math.abs(Number(row.a.at) - Number(at)) < 60000) return row;
  }
  return null;
}

// Two appointments for the same person cannot overlap, and neither can two
// for the same doctor. Reception should hear about it before the patient does.
function clash(rows, next, skipId) {
  const s1 = next.at, e1 = next.at + (next.mins || 30) * 60000;
  for (const { a } of rows) {
    if (skipId && a.id === skipId) continue;
    if (NOT_OCCUPYING.includes(a.status)) continue;
    const s2 = Number(a.at), e2 = s2 + (Number(a.mins) || 30) * 60000;
    if (!(s1 < e2 && s2 < e1)) continue;
    if (next.staff && digits10(a.staff) === next.staff) return { who: "doctor", name: a.staffName || "aa doctor", at: istTime(s2), name2: a.name };
    // one laser, one Hydrafacial machine, one room: two patients cannot be on it at once
    if (next.room && a.room && String(a.room).toLowerCase() === String(next.room).toLowerCase()) return { who: "room", name: a.room, at: istTime(s2), name2: a.name };
    if (digits10(a.ph) === next.ph) return { who: "patient", name: a.name, at: istTime(s2) };
  }
  return null;
}

// The rooms and machines that can only take one patient at a time. The owner
// keeps the list; an appointment on one of them clashes with any other on it.
const ROOMS = "sch:rooms", WAIT = "sch:wait";
const DEFAULT_ROOMS = ["Consultation", "Laser room", "Hydrafacial", "Procedure room"];
async function rooms(cfg) {
  const r = await guard.kvCommand(cfg, ["GET", ROOMS]).catch(() => ({}));
  const v = parse((r && r.result) || "", null);
  return Array.isArray(v) && v.length ? v : DEFAULT_ROOMS;
}

// People who want a slot sooner than there is one. When an appointment is
// cancelled or missed, whoever is waiting for that day (or any day) is who the
// desk should offer it to first.
async function waitlist(cfg) {
  const r = await guard.kvCommand(cfg, ["LRANGE", WAIT, "0", "99"]).catch(() => ({}));
  return ((r && r.result) || []).map((raw) => Object.assign({ raw }, parse(raw, {}))).filter((w) => w.id && w.ph);
}
async function waitFor(cfg, day) {
  return (await waitlist(cfg)).filter((w) => !w.day || w.day === day).map(({ raw, ...w }) => w);
}
async function freedSlot(cfg, a) {
  const day = istDay(a.at);
  const m = await waitFor(cfg, day);
  if (!m.length) return [];
  try {
    const push = require("./_push.js");
    if (push.enabled()) await push.notifyCap(cfg, "appts.edit", {
      title: `🕒 ${istTime(a.at)} slot khali ayindi`,
      body: `Waitlist lo ${m.length} mandi unnaru — ${m.slice(0, 3).map((w) => w.name).join(", ")}. Offer cheyandi.`,
      tab: "appts", data: { kind: "waitlist", day },
    });
  } catch (e) { console.error("schedule: waitlist push", e && e.message); }
  return m;
}

// Somebody who did not turn up is not a lost cause, they are a person whose
// morning went wrong. Ask them back rather than filing them away.
async function tellRebook(ph, first) {
  if (!ph) return false;
  try {
    const ok = await notify.sendWa(ph,
      `Hi ${first}! 🙏 Ivala mee DermaLuxe appointment miss ayinattu undi — parledu!\n\nMalli convenient time book chesukovalante ee message ki reply cheyandi 😊 Ee week slots available unnayi.`);
    if (ok) return true;
    const t = await notify.sendWaTemplate(ph, "clinic_update", [first, "Mee appointment miss ayindi — malli book chesukovalante reply cheyandi. Ee week slots unnayi."]);
    return !!(t && t.ok);
  } catch (e) { console.error("schedule: rebook", e && e.message); return false; }
}

// name: the patient's name, for the template's greeting slot. It used to take
// the message's first word, which for a booking is "📅".
async function tellPatient(ph, text, name) {
  if (!ph) return;
  // Kept in the chat too, so the desk and the agent can see what was said.
  const note = () => require("./_inbox.js").log(guard.kvConfig(), ph, { dir: "out", text, by: "clinic", via: "desk" }).catch(() => {});
  try {
    if (await notify.sendWa(ph, text)) return void await note();
    const first = String(name || "").trim().split(/\s+/)[0] || "andi";
    const t = await notify.sendWaTemplate(ph, "clinic_update", [first, String(text).slice(0, 250)]);
    if (t && t.ok) await note();
  } catch (e) { console.error("schedule: notify", e && e.message); }
}

// The agent holds a slot; the desk then rings and books a time of its own.
// Until 11 Dec both stayed: the agent's slot went on reading "unconfirmed", so
// the patient came back on "Ippude call" the same hour (desk PDF, point 1),
// got reminders for two times, and the one they did not keep was counted a
// no-show — 15 people in a fortnight. The agent's slot is filed as cancelled,
// quietly: the patient hears only about the new one. `near` limits it to slots
// within a week of the desk's, so a review weeks away is left alone.
async function retireAiSlots(cfg, phone, why, by, near) {
  const ph = digits10(phone);
  const gone = [];
  if (ph.length !== 10) return gone;
  const today0 = Date.parse(istDay(Date.now()) + "T00:00:00+05:30");
  for (const { raw, a } of await readQ(cfg)) {
    if (digits10(a.ph) !== ph || a.by !== "AI agent") continue;
    if (a.status && a.status !== "booked") continue;
    if (Number(a.at) < today0) continue;                          // an earlier day's slot is history: came or did not
    if (near && Math.abs(Number(a.at) - near) > 7 * 86400000) continue;
    await guard.kvCommand(cfg, ["LREM", Q, "1", raw]).catch(() => {});
    await guard.kvCommand(cfg, ["LPUSH", DONE, JSON.stringify(Object.assign({}, a, { status: "cancelled", replaced: why, replacedBy: by || "", replacedAt: Date.now() }))]).catch(() => {});
    gone.push(a);
  }
  if (gone.length) {
    await guard.kvCommand(cfg, ["LTRIM", DONE, "0", "499"]).catch(() => {});
    try { await require("./_memory.js").forget(cfg, ph); } catch (e) {}
  }
  return gone;
}

// Booking, in one place: the AI Office approves through here too, so a
// booking made from a suggestion gets the same clash check and sends the
// same message to the patient as one typed in by hand.
async function createAppt(cfg, me, b) {
  const ph = digits10(b.ph);
  const at = Number(b.at);
  if (!/^[6-9]\d{9}$/.test(ph)) return { code: 400, body: { error: "Valid number ivvandi" } };
  if (!at || at < Date.now() - 86400000) return { code: 400, body: { error: "Sarpaina date & time ivvandi" } };
  const next = {
    id: crypto.randomBytes(6).toString("hex"),
    ph, name: clean(b.name, 60) || "Patient", at,
    concern: clean(b.concern, 80),
    mins: Math.max(10, Math.min(240, Number(b.mins) || 30)),
    staff: digits10(b.staff), staffName: clean(b.staffName, 40),
    room: clean(b.room, 20), status: "booked", cf: false,
    note: clean(b.note, 200), by: me.name, ts: Date.now(),
    branch: require("./_branch.js").pick(b.branch, me),
  };
  // The agent's own slot for this patient is about to be replaced, so it is
  // not a clash with itself.
  const replaces = (a) => digits10(a.ph) === ph && a.by === "AI agent" && (!a.status || a.status === "booked") && Math.abs(Number(a.at) - at) <= 7 * 86400000;
  const rows = (await readQ(cfg)).filter((r) => !replaces(r.a));
  const cl = clash(rows, next, null);
  if (cl && !b.force) {
    return { code: 409, body: {
      error: cl.who === "doctor"
        ? `${cl.name} ki aa time lo already ${cl.name2 || "oka patient"} undi (${cl.at}). Vere time chudandi.`
        : cl.who === "room"
          ? `${cl.name} aa time lo ${cl.name2 || "vere patient"} tho busy (${cl.at}). Vere time leda vere machine chudandi.`
          : `Ee patient ki aa time lo already appointment undi (${cl.at}).`,
      clash: cl,
    } };
  }
  const gone = await retireAiSlots(cfg, ph, "desk booked", me.name, at);
  const fam = gone.find((a) => a.pax);                            // amma + koothuru on the agent's slot stay two
  if (fam) { next.pax = fam.pax; next.with = fam.with; }
  await guard.kvCommand(cfg, ["LPUSH", Q, JSON.stringify(next)]);
  // A visit logged after it happened (a walk-in) needs no "booked" note — on
  // 11 Dec one went out at 5:12 PM saying "5:30 am".
  if (at > Date.now()) await tellPatient(ph, `📅 ${next.name}, mee appointment book ayindi — ${istTime(at)}, ${new Date(at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}.\nDermaLuxe by Medicare, Eluru.`, next.name);
  return { code: 200, body: { ok: true, appt: shape(next) } };
}

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).end();
  const cfg = guard.kvConfig();
  if (!cfg) return json(res, 501, { error: "Storage not configured" });

  const auth = await staff.requireStaff(cfg, req);
  if (!auth.ok) return json(res, auth.code, { error: auth.error });
  const me = auth.me, allow = auth.allow;
  if (!allow("appts.view")) return json(res, 403, { error: "Mee role ki appointments chuse permission ledu" });

  const q = req.query || {}, b = (req.method === "POST" ? req.body : null) || {};
  const a = String(q.a || b.a || "day");
  if (req.method === "POST" && await guard.idem(cfg, b, res)) return json(res, 200, { ok: true, dup: true });

  // ---- appointments whose time has passed and nobody has said whether the
  // patient came. 22 of 35 in the fortnight to 18 Nov were never marked, so
  // the clinic could not tell a no-show from a visit, and the no-shows never
  // got the rebook message. The Leads screen asks about these at the top.
  if (a === "due-marks") {
    const now = Date.now();
    const list = (await readQ(cfg)).map((r) => r.a)
      .filter((x) => x.at < now - 30 * MIN && x.at > now - 48 * 3600000 && !["done", "noshow", "cancelled", "unmarked"].includes(String(x.status || "booked")))
      .sort((x, y) => x.at - y.at).slice(0, 20).map(shape);
    return json(res, 200, { ok: true, list });
  }

  // ---- the day, or the week ----
  if (a === "day" || a === "week") {
    const rl = await guard.rateLimit(cfg, `rl:sch:${me.phone}`, 300, 3600);
    if (!rl.allowed) return json(res, 429, { error: "Too many requests" });
    const brs = require("./_branch.js"), sc = brs.scope(me, q);
    const shaped = (await readQ(cfg)).filter((r) => brs.keep(sc)(r.a)).map((r) => shape(r.a));
    const desk = await deskByPhone(cfg, new Set(shaped.filter((s) => s.status === "booked" && !s.cf).map((s) => s.ph)));
    const rows = shaped.map((s) => { s.cfWhy = cfWhyOf(s, desk); return s; });

    // who can be assigned an appointment
    const users = await guard.kvCommand(cfg, ["HGETALL", "staff:users"]).catch(() => ({}));
    const uh = {}; const ua = (users && users.result) || {};
    if (Array.isArray(ua)) { for (let i = 0; i + 1 < ua.length; i += 2) uh[ua[i]] = parse(ua[i + 1], {}); }
    else Object.assign(uh, Object.fromEntries(Object.entries(ua).map(([k, v]) => [k, parse(v, {})])));
    const team = Object.keys(uh).map((ph) => ({ phone: ph, name: (uh[ph] || {}).name || ph, role: (uh[ph] || {}).role || "staff" }));

    if (a === "day") {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(q.day || "")) ? String(q.day) : istDay(Date.now());
      let list = rows.filter((r) => r.day === day).sort((x, y) => x.at - y.at);
      const mine = list.filter((r) => r.staff === me.phone);
      // "Vacharu" moves a row out of appt:q into appt:done, so the day's list
      // never showed the people who actually came — the desk could only see
      // who was still expected. Read the filed ones for this day back (11 Nov,
      // point 4). Not "unmarked" (the digest files never-marked slots there),
      // not no-shows, not cancelled: only visits.
      const dq = await guard.kvCommand(cfg, ["LRANGE", DONE, "0", "499"]).catch(() => ({}));   // the whole kept list
      const filedIds = new Set(list.map((r) => r.id).filter(Boolean));
      // v=1 wins over the status: the WhatsApp "arrived <number>" command sets
      // only v on a slot the digest had already filed as "unmarked".
      const isVisit = (a2) => { const st0 = String(a2.status || ""); return !a2.ns && st0 !== "noshow" && st0 !== "cancelled" && (a2.v || st0 === "done" || st0 === "arrived"); };
      const filed = (((dq && dq.result) || [])).map((x) => parse(x, null))
        .filter((a2) => a2 && a2.at && brs.keep(sc)(a2) && istDay(a2.at) === day && isVisit(a2))
        .filter((a2) => !(a2.id && filedIds.has(a2.id)))
        .map((a2) => Object.assign(shape(a2), { filed: true }));
      const came = list.filter((r) => r.status === "arrived" || r.status === "done").concat(filed).sort((x, y) => x.at - y.at);
      // How full the day is, which times are free, and who is worth ringing
      // to fill them — with what could go wrong on the ones already booked.
      let plan = null;
      try {
        const cap = await freeSlots(cfg, day, list);
        const noShowsBy = {};
        for (const x of (((dq && dq.result) || []))) {
          const a2 = parse(x, null);
          if (a2 && (a2.ns || a2.status === "noshow")) noShowsBy[digits10(a2.ph)] = (noShowsBy[digits10(a2.ph)] || 0) + 1;
        }
        list = list.map((r) => Object.assign({}, r, { risk: riskOf(r, noShowsBy) }));
        plan = {
          slots: cap.slots, per: cap.per || 0, closed: cap.closed,
          // no free times can mean two different things, and the screen should
          // not congratulate the clinic for a day that has simply ended
          over: !cap.closed && !cap.free.length && day <= istDay(Date.now()),
          used: list.filter((r) => !["cancelled", "noshow", "unmarked"].includes(r.status)).length,
          // Spread across the day, not the first twelve: a desk offering times
          // needs a morning, an afternoon and an evening, not four 9 o'clocks.
          free: spread(cap.free, 12),
          fill: day >= istDay(Date.now()) ? await whoToBook(cfg, day) : [],
        };
      } catch (e) { console.error("schedule: plan", e && e.message); }
      return json(res, 200, {
        ok: true, day, rows: list, mine: mine.length, team, plan,
        came,
        rooms: await rooms(cfg),
        wait: (await waitlist(cfg)).map(({ raw, ...w }) => w),
        counts: {
          total: list.length,
          came: came.length,
          booked: list.filter((r) => r.status === "booked").length,
          arrived: list.filter((r) => r.status === "arrived").length,
          done: list.filter((r) => r.status === "done").length,
          unconfirmed: list.filter((r) => r.status === "booked" && !r.cf).length,
          // slots that passed with nobody saying who came, and the ones the
          // cron is asking the desk about right now
          unmarked: list.filter((r) => r.status === "unmarked").length,
          asked: list.filter((r) => r.ask && r.status === "booked").length,
        },
      });
    }
    // Two months from today for the strip above the day view: people ask for
    // a date later this month or next month, not only this week (7 Nov).
    const days = [];
    for (let i = 0; i < 60; i++) {
      const d = istDay(Date.now() + i * 86400000);
      const list = rows.filter((r) => r.day === d);
      days.push({ day: d, total: list.length, mine: list.filter((r) => r.staff === me.phone).length,
        unconfirmed: list.filter((r) => r.status === "booked" && !r.cf).length });
    }
    // Tomorrow and the rest of the week as lists, not only as counts on the
    // strip (8 Nov, point 4).
    const today = istDay(Date.now()), wkEnd = istDay(Date.now() + 6 * 86400000);
    const soon = rows.filter((r) => r.day >= today && r.day <= wkEnd && r.status !== "cancelled").sort((x, y) => x.at - y.at).slice(0, 200);
    // Every upcoming booking nobody has rung, oldest booking first — the
    // "Confirm pending" list the desk works through (plan of 9 Nov, item 3).
    // Oldest first because that patient has waited longest for the call.
    const pending = rows.filter((r) => r.at > Date.now() && r.status === "booked" && !r.cf).sort((x, y) => x.ts - y.ts).slice(0, 100);
    return json(res, 200, { ok: true, days, team, soon, pending });
  }

  if (req.method !== "POST") return json(res, 405, { error: "POST" });
  if (!allow("appts.edit")) return json(res, 403, { error: "Mee role ki appointments marche permission ledu" });
  const rl2 = await guard.rateLimit(cfg, `rl:sche:${me.phone}`, 200, 3600);
  if (!rl2.allowed) return json(res, 429, { error: "Too many requests" });

  if (a === "create") {
    const out = await createAppt(cfg, me, b);
    if (out.code === 200 && b.fromWait) {
      const w = (await waitlist(cfg)).find((x) => x.id === clean(b.fromWait, 16));
      if (w) await guard.kvCommand(cfg, ["LREM", WAIT, "1", w.raw]).catch(() => {});
    }
    return json(res, out.code, out.body);
  }

  if (a === "rooms-save") {
    if (!allow("settings.manage")) return json(res, 403, { error: "Rooms list owner matrame marchagalaru" });
    const list = (Array.isArray(b.rooms) ? b.rooms : []).map((x) => clean(x, 30)).filter(Boolean);
    const uniq = Array.from(new Set(list.map((x) => x.toLowerCase()))).map((l) => list.find((x) => x.toLowerCase() === l)).slice(0, 20);
    await guard.kvCommand(cfg, ["SET", ROOMS, JSON.stringify(uniq)]);
    return json(res, 200, { ok: true, rooms: uniq.length ? uniq : DEFAULT_ROOMS });
  }

  if (a === "wait-add") {
    const ph = digits10(b.ph);
    if (!/^[6-9]\d{9}$/.test(ph)) return json(res, 400, { error: "Valid number ivvandi" });
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.day || "")) ? String(b.day) : "";
    const w = { id: crypto.randomBytes(5).toString("hex"), ph, name: clean(b.name, 60) || "Patient", concern: clean(b.concern, 80), day, when: clean(b.when, 40), ts: Date.now(), by: me.name };
    await guard.kvCommand(cfg, ["RPUSH", WAIT, JSON.stringify(w)]);
    await guard.kvCommand(cfg, ["LTRIM", WAIT, "-100", "-1"]).catch(() => {});
    return json(res, 200, { ok: true, wait: w });
  }
  if (a === "wait-remove" || a === "wait-offer") {
    const w = (await waitlist(cfg)).find((x) => x.id === clean(b.wid, 16));
    if (!w) return json(res, 404, { error: "Waitlist lo ledu — evaro ippatike chusaru" });
    if (a === "wait-remove") {
      await guard.kvCommand(cfg, ["LREM", WAIT, "1", w.raw]).catch(() => {});
      return json(res, 200, { ok: true });
    }
    const at = Number(b.at);
    if (!at) return json(res, 400, { error: "E time offer chestunnaro ivvandi" });
    const first = String(w.name || "").trim().split(" ")[0] || "andi";
    const when = `${istTime(at)}, ${new Date(at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" })}`;
    await tellPatient(w.ph, `Namaste ${first} garu 🙏 DermaLuxe lo ${when} ki oka slot khali ayindi${w.concern ? " (" + w.concern + ")" : ""}.\n\nKavalante ee message ki *YES* ani reply cheyandi — mee peru meeda book chestam 😊`, w.name);
    const next = Object.assign({}, w, { offered: (w.offered || []).concat([{ at, ts: Date.now(), by: me.name }]).slice(-5) });
    delete next.raw;
    await guard.kvCommand(cfg, ["LREM", WAIT, "1", w.raw]).catch(() => {});
    await guard.kvCommand(cfg, ["RPUSH", WAIT, JSON.stringify(next)]).catch(() => {});
    return json(res, 200, { ok: true, offered: when });
  }

  // For a reschedule, `at` is where it is going — the record is still found at
  // `oldAt`. Records the agent wrote have no id, so that lookup matters.
  const found = await findOne(cfg, b.id, b.ph, b.oldAt || b.at);
  if (!found) return json(res, 404, { error: "Appointment dorakaledu — refresh chesi malli try cheyandi" });
  const cur = Object.assign({}, found.a);
  if (!cur.id) cur.id = crypto.randomBytes(6).toString("hex");   // give legacy records one

  // The desk rang and the patient said yes. Until now "confirmed" could only
  // be set by the patient tapping a WhatsApp button; a call that ended in
  // "vastanu" had nowhere to go, so the row kept nagging (9 Nov).
  // A note after a confirm call that did not end in "vastanu" — ettaledu,
  // malli call cheyyamannaru, time marchali — kept on the slot itself (desk
  // PDF 2 Dec, point 2: "call ayaka note rasukunalay option kavali"). The
  // last five are kept; each is also in the team's audit.
  if (a === "cnote") {
    const text = clean(b.text, 200);
    if (text.length < 2) return json(res, 400, { error: "Note raayandi" });
    const next = Object.assign({}, cur, { cnotes: (Array.isArray(cur.cnotes) ? cur.cnotes : []).concat([{ ts: Date.now(), by: me.name, text }]).slice(-5) });
    await replace(cfg, found.raw, next);
    await guard.kvCommand(cfg, ["LPUSH", "staff:audit", JSON.stringify({ ts: Date.now(), by: me.name, phone: me.phone, what: `slot ${digits10(cur.ph)} ${istDay(cur.at)} ${istTime(cur.at)}: ${text}`.slice(0, 200) })]).catch(() => {});
    await guard.kvCommand(cfg, ["LTRIM", "staff:audit", "0", "199"]).catch(() => {});
    return json(res, 200, { ok: true, appt: shape(next) });
  }

  if (a === "confirm") {
    const next = Object.assign({}, cur, { cf: true, cfAt: Date.now(), cfBy: me.name, cfVia: "desk" });
    await replace(cfg, found.raw, next);
    return json(res, 200, { ok: true, appt: shape(next) });
  }

  // move it, and tell the patient
  if (a === "move") {
    const at = Number(b.at);
    if (!at) return json(res, 400, { error: "Kotha time ivvandi" });
    const next = Object.assign({}, cur, { at, r9: false, r2: false, cf: false, movedBy: me.name, movedAt: Date.now() });
    const rows = await readQ(cfg);
    const cl = clash(rows, shape(next), cur.id);
    if (cl && !b.force) return json(res, 409, { error: `Aa time lo already undi (${cl.at}). Vere time chudandi.`, clash: cl });
    await replace(cfg, found.raw, next);
    await tellPatient(cur.ph, `📅 ${cur.name || "Hi"}, mee appointment ${istTime(at)} ki marchamu (${new Date(at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}). Ibbandi unte cheppandi.`, cur.name);
    return json(res, 200, { ok: true, appt: shape(next) });
  }

  if (a === "assign") {
    const next = Object.assign({}, cur, {
      staff: digits10(b.staff), staffName: clean(b.staffName, 40),
      room: clean(b.room, 20), mins: Math.max(10, Math.min(240, Number(b.mins) || cur.mins || 30)),
    });
    const rows = await readQ(cfg);
    const cl = next.staff ? clash(rows, shape(next), cur.id) : null;
    if (cl && cl.who === "doctor" && !b.force) return json(res, 409, { error: `Aa time lo vaariki already ${cl.name2 || "oka patient"} undi (${cl.at}).`, clash: cl });
    await replace(cfg, found.raw, next);
    return json(res, 200, { ok: true, appt: shape(next) });
  }

  if (a === "status") {
    const st = String(b.status || "").toLowerCase();
    if (!STATUS.includes(st)) return json(res, 400, { error: "bad status" });
    const next = Object.assign({}, cur, { status: st, note: b.note !== undefined ? clean(b.note, 200) : cur.note });
    // The same marks the WhatsApp "arrived <number>" command leaves, so the
    // weekly report, the agent's memory and the history read one visit the
    // same way whichever button recorded it.
    if (st === "done") next.v = 1;
    if (st === "arrived") next.arrived = Date.now();
    if (st === "cancelled") {
      await guard.kvCommand(cfg, ["LREM", Q, "1", found.raw]).catch(() => {});
      await guard.kvCommand(cfg, ["LPUSH", DONE, JSON.stringify(next)]).catch(() => {});
      await guard.kvCommand(cfg, ["LTRIM", DONE, "0", "499"]).catch(() => {});
      await tellPatient(cur.ph, `${cur.name || "Hi"}, mee appointment cancel chesamu. Kotha time kavalante ee message ki reply cheyandi 🙏`, cur.name);
      return json(res, 200, { ok: true, cancelled: true, freed: { at: cur.at, mins: cur.mins || 30 }, waitMatches: cur.at > Date.now() ? await freedSlot(cfg, cur) : [] });
    }
    try { await require("./_memory.js").forget(cfg, cur.ph); } catch (e) {}
    if (st === "done" || st === "noshow") {
      // Marking a no-show over WhatsApp has always invited the patient to
      // rebook. Marking the same thing here did not — it just filed them away
      // and they were never heard from again. Same state, same message.
      let invited = false;
      if (st === "noshow" && !cur.ns) {
        next.ns = 1;
        const first = String(cur.name || "").trim().split(" ")[0] || "andi";
        invited = await tellRebook(cur.ph, first);
      }
      await guard.kvCommand(cfg, ["LREM", Q, "1", found.raw]).catch(() => {});
      await guard.kvCommand(cfg, ["LPUSH", DONE, JSON.stringify(next)]).catch(() => {});
      await guard.kvCommand(cfg, ["LTRIM", DONE, "0", "499"]).catch(() => {});
      return json(res, 200, { ok: true, appt: shape(next), moved: "done", invited });
    }
    await replace(cfg, found.raw, next);
    return json(res, 200, { ok: true, appt: shape(next) });
  }

  return json(res, 400, { error: "Unknown action" });
};

module.exports.createAppt = createAppt;
module.exports.retireAiSlots = retireAiSlots;
module.exports.nextFree = nextFree;
