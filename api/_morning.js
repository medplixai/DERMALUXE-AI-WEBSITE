// The owner's late-morning note (11 Dec, "anni cheyyi"): while there is still
// a day left to act in — today's slots, which of the agent's nobody has rung,
// and the night's enquiries still waiting. The 9 AM report comes before the
// desk has done anything and the 9 PM one after it is too late.
const guard = require("./_guard.js");

const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);
const DAY = 86400000, H = 3600000;
const istDay = (ts) => new Date(ts + 330 * 60000).toISOString().slice(0, 10);
const midnight = (ts) => Date.parse(istDay(ts) + "T00:00:00+05:30");
const clock = (ts) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).format(new Date(ts));
const who = (a) => String(a.name || a.label || "Patient").trim().split(" ")[0].slice(0, 20) || ten(a.ph);

async function list(cfg, k, n) {
  const r = await guard.kvCommand(cfg, ["LRANGE", k, "0", String(n)]).catch(() => ({}));
  return ((r && r.result) || []).map((x) => parse(x, null)).filter(Boolean);
}
async function hash(cfg, k) {
  const r = await guard.kvCommand(cfg, ["HGETALL", k]).catch(() => ({}));
  return guard.hashOf((r && r.result) || []) || {};
}

// Returns null on Sunday: the clinic is shut and nobody is to ring anybody.
async function build(cfg, now) {
  now = now || Date.now();
  if (new Date(now + 330 * 60000).getUTCDay() === 0) return null;
  const t0 = midnight(now);
  const [queue, done, leads, status, statusAt, notes] = await Promise.all([
    list(cfg, "appt:q", 399), list(cfg, "appt:done", 499), list(cfg, "dl_leads", 399),
    hash(cfg, "dl_status"), hash(cfg, "dl_status_ts"), hash(cfg, "dl_notes"),
  ]);
  const all = queue.concat(done).filter((a) => a.at && a.status !== "cancelled");
  const today = all.filter((a) => a.at >= t0 && a.at < t0 + DAY);
  const unrung = queue.filter((a) => a.by === "AI agent" && !a.cf && (!a.status || a.status === "booked") && a.at > now && a.at < t0 + 2 * DAY).sort((x, y) => x.at - y.at);
  const unrungToday = unrung.filter((a) => a.at < t0 + DAY);

  // Since 9 PM last night; on a Monday, since 9 PM on Saturday.
  const from = t0 - (new Date(now + 330 * 60000).getUTCDay() === 1 ? DAY : 0) - 3 * H;
  const to = t0 + 9 * H;
  const acad = require("./_acadfu.js").isAcademyLead;
  const notesReal = require("./_notes.js").real;
  const seen = new Set(), night = [], waiting = [];
  for (const l of leads) {
    const ph = ten(l.phone);
    if (!(l.ts >= from && l.ts < to) || ph.length !== 10 || l.type === "job" || acad(l) || seen.has(ph)) continue;
    seen.add(ph); night.push(l);
    const key = `${l.ts}|${ph}`;
    const touched = statusAt[key] || (status[key] && status[key] !== "new") || notesReal(parse(notes[key] || "[]", [])).length
      || all.some((a) => ten(a.ph) === ph && a.by !== "AI agent");
    if (!touched) waiting.push(l);
  }

  const y = all.filter((a) => a.at >= t0 - DAY && a.at < t0);
  const came = y.filter((a) => a.status === "done" || a.status === "arrived").length;
  const missed = y.filter((a) => a.status === "noshow").length;
  const unmarked = y.length - came - missed;

  const names = (rows) => rows.slice(0, 6).map((a) => `${who(a)} ${clock(a.at)}`).join(", ") + (rows.length > 6 ? ` +${rows.length - 6}` : "");
  const lines = [
    "☀️ *Ivala 11 gantala summary*",
    "",
    `📅 Ivala appointments: *${today.length}*`,
    unrungToday.length ? `🔴 Ivala AI slots, confirm call avvanivi: *${unrungToday.length}* — ${names(unrungToday)}` : "✅ Ivala AI slots lo confirm call migilinavi levu",
  ];
  if (unrung.length > unrungToday.length) lines.push(`🟠 Repati AI slots, confirm call avvanivi: *${unrung.length - unrungToday.length}*`);
  lines.push(night.length
    ? `🌙 Rathri vachina leads: ${night.length}, inka evaru touch cheyyanivi: *${waiting.length}*${waiting.length ? " — " + waiting.slice(0, 6).map(who).join(", ") + (waiting.length > 6 ? ` +${waiting.length - 6}` : "") : ""}`
    : "🌙 Rathri kotha leads levu");
  if (y.length) lines.push(`📊 Ninna: vacharu ${came}, raaledu ${missed}${unmarked ? `, mark cheyyanivi ${unmarked}` : ""}`);
  lines.push("", "Staff app → Leads → Ippude call lo unnayi.");
  return { body: lines.join("\n"), today: today.length, unrung: unrungToday.length, night: night.length, waiting: waiting.length };
}

// Once a day, to the owner.
async function send(cfg, now) {
  const rep = await build(cfg, now);
  if (!rep) return 0;
  const nx = await guard.kvCommand(cfg, ["SET", `am:rep:${istDay(now || Date.now())}`, "1", "NX", "EX", "86400"]).catch(() => ({}));
  if (!nx || !nx.result) return 0;
  const notify = require("./_notify.js");
  let n = 0;
  for (const ph of guard.ownerPhones()) if (await notify.teamSend(cfg, ph, rep.body).catch(() => false)) n++;
  return n;
}

module.exports = { build, send };
