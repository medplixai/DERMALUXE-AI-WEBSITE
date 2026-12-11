// Someone using the clinic's WhatsApp to proposition or abuse. On 9 Dec the
// agent went on answering sexual messages for a quarter of an hour, wrote to
// the same person again the next morning, and the desk sent its "calling you
// now" note. One polite line, then quiet: no replies, no follow-ups, off the
// call list, and the owner told. A colleague replying from the app undoes it.
const guard = require("./_guard.js");

const LINE = "Ee number clinic skin & hair appointments kosam matrame andi 🙏";
const DAYS = 30;
const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);

async function muted(cfg, phone) {
  const r = await guard.kvCommand(cfg, ["GET", `wa:mute:${ten(phone)}`]).catch(() => ({}));
  return !!(r && r.result);
}

async function mute(cfg, phone, name, said) {
  const ph = ten(phone);
  const nx = await guard.kvCommand(cfg, ["SET", `wa:mute:${ph}`, "1", "NX", "EX", String(DAYS * 86400)]).catch(() => ({}));
  if (!nx || !nx.result) return;
  await guard.kvCommand(cfg, ["SADD", "optout", ph]).catch(() => {});
  try { await require("./schedule.js").retireAiSlots(cfg, ph, "abuse", "AI"); } catch (e) { console.error("abuse: slot", e && e.message); }
  try {
    const lr = await guard.kvCommand(cfg, ["LRANGE", "dl_leads", "0", "399"]);
    for (const raw of ((lr && lr.result) || [])) {
      let l; try { l = JSON.parse(raw); } catch (e) { continue; }
      if (!l || ten(l.phone) !== ph) continue;
      const key = `${l.ts}|${ph}`;
      await guard.kvCommand(cfg, ["HSET", "dl_status", key, "closed"]);
      await guard.kvCommand(cfg, ["HSET", "dl_status_ts", key, String(Date.now())]);
      await guard.kvCommand(cfg, ["HSET", "dl_outcome", key, "dnd"]);
    }
  } catch (e) { console.error("abuse: lead", e && e.message); }
  const body = `⛔ *Asabhya messages — AI aapesindi*\n\n👤 ${name || "?"} (${ph})\n💬 "${String(said || "").slice(0, 120)}"\n\nIka AI reply ivvadu, follow-ups vellavu, call list lo raadu. Staff ki call cheyyoddu ani cheppandi.\nPorapatu aithe: app lo Chats → ee number ki meere reply ivvandi, malli normal avutundi.`;
  const notify = require("./_notify.js");
  for (const to of guard.ownerPhones()) await notify.teamSend(cfg, to, body).catch(() => false);
}

async function unmute(cfg, phone) {
  const ph = ten(phone);
  if (!(await muted(cfg, ph))) return false;
  await guard.kvCommand(cfg, ["DEL", `wa:mute:${ph}`]).catch(() => {});
  await guard.kvCommand(cfg, ["SREM", "optout", ph]).catch(() => {});
  return true;
}

module.exports = { mute, muted, unmute, LINE };
