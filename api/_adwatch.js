// Telling the owner when the ads have gone quiet.
//
// The Instagram boosts are paid from a prepaid balance in an ad account we
// cannot read. On 27 November 2026 that balance ran out: for three days no ad
// was shown, chats from ads fell from about twenty a day to one, leads fell
// from forty to three, and nobody knew why until the owner asked on 1 Dec.
//
// We cannot see the balance, but we can see its effect: every chat that comes
// from an ad carries Meta's referral, and whatsapp.js notes the time of the
// last one in ad:last. If three daytime hours pass without one while ads were
// running in the last few days, the owner is told on WhatsApp — once, and once
// more the next day if it is still quiet. Ads switched off on purpose stop the
// alerts on their own after three days of silence.
//
// Only daytime counts: a quiet night is normal, so the clock starts at 9 AM
// Eluru time, and the first alert can go at noon.
//
// KV: ad:last — ms of the last chat from a paid ad (whatsapp.js)
//     ad:quiet — {last, n, at}: which silence was reported, how often, when
const guard = require("./_guard.js");

const QUIET_MS = 3 * 3600000;        // three daytime hours with no ad chat
const GIVE_UP_MS = 3 * 86400000;     // ads off for three days: switched off on purpose
const AGAIN_MS = 20 * 3600000;       // a reminder the next day, if still quiet
const MAX_ALERTS = 2;

// 9 AM today, Eluru time, as ms.
function nineAm(now) {
  const day = new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return Date.parse(day + "T09:00:00+05:30");
}

// Pure: should we alert now? `mark` is what ad:quiet holds.
function decide(now, last, mark) {
  const hour = Number(new Date(now).toLocaleString("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }));
  if (!last || hour < 9 || hour >= 21) return { alert: false, why: "night or never" };
  if (now - last > GIVE_UP_MS) return { alert: false, why: "ads off for days" };
  const quietFor = now - Math.max(last, nineAm(now));
  if (quietFor < QUIET_MS) return { alert: false, why: "chats coming" };
  const m = mark && mark.last === last ? mark : { last, n: 0, at: 0 };
  if (m.n >= MAX_ALERTS) return { alert: false, why: "told enough" };
  if (m.n && now - m.at < AGAIN_MS) return { alert: false, why: "told today" };
  return { alert: true, n: m.n + 1, hours: Math.floor((now - last) / 3600000) };
}

function message(last, hours) {
  const when = new Date(last).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  return `⚠️ *Ads nunchi chats aagipoyayi*\n\nChivari ad chat: ${when} (${hours} gantala kritham). Ads run avutunte rojuku 15–30 chats vastayi.\n\n` +
    `Chala sarlu kaaranam: Instagram ads account lo *prepaid balance aipoyindi* (27 Nov laaga). Billing & payments → Prepaid balance chudandi, takkuva unte Add funds cheyyandi.\n\n` +
    `Ads meere aapi unte ee message ni pattinchukokandi.`;
}

async function run(cfg, now) {
  now = now || Date.now();
  if (!cfg) return { alert: false, why: "no store" };
  const last = Number(((await guard.kvCommand(cfg, ["GET", "ad:last"]).catch(() => ({}))) || {}).result) || 0;
  let mark = null;
  try { mark = JSON.parse(((await guard.kvCommand(cfg, ["GET", "ad:quiet"])) || {}).result || "null"); } catch (e) { mark = null; }
  const d = decide(now, last, mark);
  if (!d.alert) return d;
  // Marked before sending: two crons at once must not both send.
  await guard.kvCommand(cfg, ["SET", "ad:quiet", JSON.stringify({ last, n: d.n, at: now }), "EX", String(7 * 86400)]).catch(() => {});
  const notify = require("./_notify.js");
  let sent = 0;
  for (const ph of guard.ownerPhones()) { if (await notify.teamSend(cfg, ph, message(last, d.hours)).catch(() => false)) sent++; }
  return Object.assign(d, { sent });
}

module.exports = { run, decide, message, QUIET_MS };
