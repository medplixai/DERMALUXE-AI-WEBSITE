// Medicine reminders for DermaLuxe patients. The doctor writes the
// prescription in the hospital system; it sends only WHEN (morning, noon,
// evening, night), before or after food, and for how many days. No medicine
// name ever comes here: families share phones, and the patient has the
// prescription. Asked once; only a yes starts them.
//
// KV: med:<phone> the one live plan (a newer visit replaces it), med:list the
// phones with a plan, med:s:<phone>:<day><slot> one send per slot.
const guard = require("./_guard.js");
const notify = require("./_notify.js");
const inbox = require("./_inbox.js");

const AT = { m: 8 * 60, a: 13 * 60 + 30, e: 18 * 60, n: 20 * 60 + 30 };
const WORD = { m: "udayam", a: "madhyahnam", e: "sayantram", n: "ratri" };
const SLOTS = ["m", "a", "e", "n"];
const YES = "Gurthu cheyandi", NO = "Reminder vaddu", TOOK = "Vesukunnanu", STOP = "Reminders aapandi";
const MAX_DAYS = 30, DAY = 86400000, IST = 330 * 60000;
const DUE_FOR = 75;            // minutes a slot stays sendable, for a cron every 15
const ASK_FOR = DAY;           // an offer not sent, or not answered, lapses

const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istMin = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const daysFrom = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const sendingHours = (ms) => istMin(ms) >= 8 * 60 && istMin(ms) < 21 * 60;

function readItems(list) {
  return (Array.isArray(list) ? list : []).slice(0, 40).map((i) => ({
    slots: SLOTS.filter((s) => Array.isArray(i && i.slots) && i.slots.includes(s)),
    food: i && (i.food === "before" || i.food === "after") ? i.food : null,
    days: Math.max(0, Math.min(MAX_DAYS, Math.floor(Number(i && i.days) || 0))),
  })).filter((i) => i.slots.length && i.days);
}
const longest = (items) => Math.max(0, ...items.map((i) => i.days));
const itemsAt = (plan, day, slot) => plan.items.filter((i) => i.slots.includes(slot) && daysFrom(plan.visitDate, day) >= 0 && daysFrom(plan.visitDate, day) < i.days);
// Half an hour earlier when something in the slot goes before food.
const minuteOf = (slot, items) => Math.max(8 * 60, AT[slot] - (items.some((i) => i.food === "before") ? 30 : 0));
const foodWord = (items) => items.every((i) => i.food === "before") ? " (tinaka mundu)" : items.every((i) => i.food === "after") ? " (tinna tarvata)" : "";

async function read(cfg, ph) {
  const r = await guard.kvCommand(cfg, ["GET", `med:${ph}`]).catch(() => ({}));
  try { return JSON.parse((r && r.result) || "null"); } catch (e) { return null; }
}
async function write(cfg, ph, plan) {
  await guard.kvWrite(cfg, ["SET", `med:${ph}`, JSON.stringify(plan), "EX", String(45 * 86400)]);
  await guard.kvCommand(cfg, ["SADD", "med:list", ph]);
}
async function drop(cfg, ph) {
  await guard.kvCommand(cfg, ["DEL", `med:${ph}`]);
  await guard.kvCommand(cfg, ["SREM", "med:list", ph]);
}

// Free text with buttons inside the 24-hour window, the approved template outside.
async function say(cfg, ph, text, buttons, template, params) {
  let ok = await notify.sendWaButtons(ph, text, buttons);
  if (!ok) ok = (await notify.sendWaTemplate(ph, template, params, "en")).ok;
  if (ok) await inbox.log(cfg, ph, { dir: "out", text, by: "clinic", via: "desk", quiet: true }).catch(() => {});
  return ok;
}

async function ask(cfg, ph, plan, now) {
  const slots = SLOTS.filter((s) => plan.items.some((i) => i.slots.includes(s))).map((s) => WORD[s]).join(", ");
  const when = `${slots} – ${longest(plan.items)} rojulu`;
  const ok = await say(cfg, ph, `Namaste ${plan.name} garu 🙏\nDoctor raasina mandulu time ki vesukovadaniki ikkada WhatsApp lo gurthu cheyamantara? (${when})`,
    [YES, NO], "dl_med_offer_v1", [plan.name, when]);
  if (ok) { plan.status = "asked"; plan.askedAt = now; await write(cfg, ph, plan); }
  return ok;
}

// A new or changed prescription from the hospital system.
async function save(cfg, phone, b, now) {
  const ph = ten(phone);
  const items = readItems(b.items);
  const visitDate = /^\d{4}-\d\d-\d\d$/.test(b.visitDate || "") ? b.visitDate : istDay(now);
  const visit = String(b.consultationId || "").slice(0, 60);
  const old = await read(cfg, ph);
  if (!items.length) {                                   // switched off, or nothing daily left
    if (old && old.visit === visit) await drop(cfg, ph);
    return { stopped: true };
  }
  if (old && old.visit !== visit && old.visitDate > visitDate) return { older: true };
  const name = String(b.name || "").replace(/\s+/g, " ").trim().slice(0, 40) || "andi";
  if (old && old.visit === visit) {                      // the doctor changed it: same consent
    Object.assign(old, { items, visitDate, name });
    await write(cfg, ph, old);
    return { revised: true };
  }
  const plan = { visit, visitDate, name, items, status: "pending", at: now, unanswered: 0 };
  await write(cfg, ph, plan);
  if (sendingHours(now)) await ask(cfg, ph, plan, now);
  return { saved: true };
}

async function tick(cfg, now) {
  const out = { asked: 0, sent: 0, ended: 0 };
  if (!sendingHours(now)) return out;
  const r = await guard.kvCommand(cfg, ["SMEMBERS", "med:list"]).catch(() => ({}));
  const day = istDay(now);
  for (const ph of ((r && r.result) || []).slice(0, 500)) {
    const plan = await read(cfg, ph);
    const over = !plan || daysFrom(plan.visitDate, day) >= longest(plan.items)
      || (plan.status === "pending" && now - plan.at > ASK_FOR)
      || (plan.status === "asked" && now - plan.askedAt > ASK_FOR)
      || await guard.setHas(cfg, "optout", ph);
    if (over) { await drop(cfg, ph); out.ended++; continue; }
    if (plan.status === "pending") { if (await ask(cfg, ph, plan, now)) out.asked++; continue; }
    if (plan.status !== "active") continue;
    for (const s of SLOTS) {
      const items = itemsAt(plan, day, s);
      if (!items.length) continue;
      const at = minuteOf(s, items), late = istMin(now) - at;
      if (late < 0 || late >= DUE_FOR) continue;
      // on the day they said yes, a time already gone is not chased
      if (istDay(plan.answeredAt) === day && at < istMin(plan.answeredAt)) continue;
      const once = await guard.kvCommand(cfg, ["SET", `med:s:${ph}:${day}${s}`, "1", "NX", "EX", "172800"]);
      if (!once || !once.result) continue;
      // Six in a row unanswered and no open chat: they are not reading them.
      if (plan.unanswered >= 6 && !(await notify.windowOpen(cfg, ph))) { await drop(cfg, ph); out.ended++; break; }
      const word = WORD[s] + foodWord(items);
      if (await say(cfg, ph, `${plan.name} garu, mee ${word} mandulu vesukune time ayindi 💊\nPrescription lo raasinattu vesukondi. Doubt unte ikkade adagandi.`,
        [TOOK, STOP], "dl_med_v1", [plan.name, word])) {
        out.sent++; plan.unanswered++; await write(cfg, ph, plan);
      }
    }
  }
  return out;
}

// The patient's tap (or the same words typed). Returns the answer, or null
// when this message is not about reminders.
async function reply(cfg, phone, text, now) {
  const ph = ten(phone);
  const said = String(text || "").trim().toLowerCase();
  const which = [YES, NO, TOOK, STOP].find((w) => w.toLowerCase() === said);
  if (!which) return null;
  const plan = await read(cfg, ph);
  if (!plan) return null;
  if (which === NO || which === STOP) {
    await drop(cfg, ph);
    return "Sare andi, reminders pampamu 🙏 Mandulu doctor cheppinattu vesukondi.";
  }
  if (which === YES) {
    if (plan.status !== "active") { plan.status = "active"; plan.answeredAt = now; await write(cfg, ph, plan); }
    return "Sare andi 🙏 Time ki ikkade gurthu chesthamu.";
  }
  plan.unanswered = 0;
  await write(cfg, ph, plan);
  return "Manchidi andi 👍";
}

module.exports = { save, tick, reply, readItems, minuteOf, YES, NO, TOOK, STOP };
