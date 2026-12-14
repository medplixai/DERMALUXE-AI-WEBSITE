// Things the agent must not say or do, checked in code (WhatsApp check of
// 12-14 Dec): it promised a pregnant patient a reminder "after delivery" that
// nothing will ever send, promised "the team will call today" on a Sunday, and
// blocked a slot for someone who had only asked the price. A patient already
// under treatment asking how to use a medicine was handled as a new enquiry.
const guard = require("./_guard.js");

const sentences = (line) => line.split(/(?<=[.!?🙏😊])\s+/u);
const LATER_PROMISE = /(reminder|gurtu)[^.!?\n]{0,60}(pamp|chest[ha]a?m|chesta|chestanu|istanu)|(message|msg)\s+pamp(ista|utha|uta)|రిమైండర్[^.!?\n]{0,60}(పంప|చేస్త)/i;
const TODAY = /ivala|ippude|ee roju|today|ఈరోజు|ఇవాళ/i;
const WILL_CALL = /team[^\n]*(call|కాల్)|call\s+ches(t|i)/i;
const isSunday = (now) => new Date((now || Date.now()) + 5.5 * 3600000).getUTCDay() === 0;

function fix(reply, now) {
  const text = String(reply || "");
  const sunday = isSunday(now);
  let cut = 0, said = new Set();
  const lines = text.split("\n").map((line) => {
    const out = [];
    for (const s of sentences(line)) {
      if (LATER_PROMISE.test(s) && !/appointment|slot/i.test(s)) { cut++; said.add("Meeku veelu ainappudu ikkade message cheyandi 🙏"); continue; }
      if (sunday && TODAY.test(s) && WILL_CALL.test(s)) { cut++; said.add("Ivala Sunday kabatti mana team repu (Monday) call chestundi 🙏"); continue; }
      out.push(s);
    }
    return out.join(" ");
  });
  if (!cut) return { reply: text, cut };
  return { reply: [lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), ...said].filter(Boolean).join("\n\n"), cut };
}

// Asking what it costs is not choosing a time.
const PRICE = /\b(how much|entha|enta|rate|cost|price|charges?|fees?|amount)\b|ఎంత|ధర/i;
const PICKED = /\d\s*(am|pm|gantal)|\d{1,2}[:.]\d{2}|\d{1,2}\s*(–|-|to)\s*\d{1,2}|\b(ivala|repu|ellundi|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|somavaram|sanivaram|udayam|sayantram|saayantram|morning|evening|slot|book|ok|okay|sare|avunu|yes|vastanu|vasta)\b|రేపు|ఈరోజు/i;
const priceOnly = (text) => PRICE.test(String(text || "")) && !PICKED.test(String(text || ""));
const BLOCKED = /(block|hold|book)\s*(chestunnanu|chestunna|chesanu|chesa|chestanu\b)|బ్లాక్ చేస/i;
function unblock(reply) {
  const text = String(reply || "");
  let cut = 0;
  const lines = text.split("\n").map((line) => sentences(line).filter((s) => { const hit = BLOCKED.test(s) && !/\?/.test(s); if (hit) cut++; return !hit; }).join(" "));
  if (!cut) return text;
  const kept = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return /\?/.test(kept) ? kept : `${kept}${kept ? "\n\n" : ""}Meeku e roju, e time convenient andi?`;
}

// "ee lotion ela vadali" from someone we are already treating.
const MEDICINE = /\b(lotion|cream|tablets?|medicines?|mandu|mandulu|serum|shampoo|solution|ointment|injection|capsules?|gel|face ?wash)\b|లోషన్|మందు|క్రీమ్|టాబ్లెట్|సీరం|షాంపూ/i;
const HOWTO = /\b(ela|eppudu|enni|how|when|vad[a-z]*|vaad[a-z]*|apply|ray[a-z]+|pettu[a-z]*|thees[a-z]+|teesu[a-z]+|veyy?a[a-z]*)\b|ఎలా|ఎప్పుడు|వాడ|రాయ/i;
const medicineQuestion = (text) => MEDICINE.test(String(text || "")) && HOWTO.test(String(text || ""));

const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);
// Seen by us before: a visit marked done, or a lead marked visited.
async function existingPatient(cfg, phone) {
  const ph = ten(phone);
  try {
    // billed, prescribed or recalled through HMS (hms-send.js)
    const hms = await guard.kvCommand(cfg, ["GET", `hms:pt:${ph}`]);
    if (hms && hms.result) return true;
    const done = await guard.kvCommand(cfg, ["LRANGE", "appt:done", "0", "499"]);
    for (const raw of ((done && done.result) || [])) { try { const a = JSON.parse(raw); if (ten(a.ph) === ph && a.status === "done") return true; } catch (e) {} }
    const leads = await guard.kvCommand(cfg, ["LRANGE", "dl_leads", "0", "599"]);
    for (const raw of ((leads && leads.result) || [])) {
      let l; try { l = JSON.parse(raw); } catch (e) { continue; }
      if (ten(l && l.phone) !== ph) continue;
      const s = await guard.kvCommand(cfg, ["HGET", "dl_status", `${l.ts}|${ph}`]);
      if (s && s.result === "visited") return true;
    }
  } catch (e) {}
  return false;
}

const PATIENT_CTX = "[THIS IS OUR EXISTING PATIENT asking how to use a medicine we gave. The clinic team and doctor have just been told. Say the doctor/team will tell them the exact way to use it and they can also call 99591 34666. Do NOT guess dose or timing, do NOT pitch treatments, ask their town or concern, or offer consultation slots.] ";

// One message to the owner and doctors, at most once in six hours.
async function tellDoctor(cfg, phone, name, said) {
  const ph = ten(phone);
  const nx = await guard.kvCommand(cfg, ["SET", `ntf:med:${ph}`, "1", "NX", "EX", "21600"]).catch(() => ({}));
  if (!nx || !nx.result) return 0;
  let doctors = [];
  try {
    const ur = await guard.kvCommand(cfg, ["HGETALL", "staff:users"]);
    doctors = Object.entries(guard.hashOf(ur && ur.result) || {}).filter(([, v]) => { try { const u = JSON.parse(v); return u && !u.off && u.role === "doctor"; } catch (e) { return false; } }).map(([p]) => p);
  } catch (e) {}
  const team = Array.from(new Set(guard.ownerPhones().concat(doctors).map(ten).filter((x) => x.length === 10)));
  const body = `💊 *Mana patient medicine gurinchi adugutunnaru*\n\n👤 ${name || "Patient"} (${ph})\n💬 "${String(said || "").slice(0, 160)}"\n\nDoctor / team call chesi ela vadalo cheppandi. App → Chats lo ee number.`;
  const notify = require("./_notify.js");
  let reached = 0;
  for (const to of team) if (await notify.teamSend(cfg, to, body, { urgent: true }).catch(() => false)) reached++;
  return reached;
}

module.exports = { fix, priceOnly, unblock, medicineQuestion, existingPatient, tellDoctor, PATIENT_CTX };
