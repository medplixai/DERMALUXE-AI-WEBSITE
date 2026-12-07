// GET /api/cron-daily — Vercel Cron, 01:30 UTC = 7:00 AM IST daily.
// Builds today's poster (see _daily.js), queues it in adm:queue for 8:30 AM
// IST (cron-post publishes it to Instagram + Facebook), and WhatsApps a
// preview to the owner + clinic numbers. Also callable by the WhatsApp admin
// command "daily post now" (?now=1 → publishes immediately instead of queueing).
//
// KV switch: dp:enabled = "0" pauses the auto-post (admin: "daily off"/"daily on").
// ?preview=1[&topic=<key>] builds a poster, WhatsApps it to the owner, and
// leaves no trace — nothing queued, nothing published, nothing recorded.
const guard = require("./_guard.js");
const daily = require("./_daily.js");
const admin = require("./_admin.js");

const BASE = "https://www.dermaluxe.ai";

async function waImage(to, url, caption) {
  const token = process.env.WA_CLOUD_TOKEN;
  const phoneId = String(process.env.WA_PHONE_ID_ALLOWLIST || "1237387512796539").split(",")[0].trim();
  if (!token || !phoneId || !to) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: "whatsapp", to: `91${to}`, type: "image", image: { link: url, caption: String(caption || "").slice(0, 900) } }),
    });
    return r.ok;
  } catch (e) { return false; }
}
// The poster to the owners. 20 Nov, 7 AM: it went as a picture to phones
// whose 24-hour window was shut, Meta took it and dropped it, and the text
// fallback beside it (which a shut window drops too) never ran. A shut window
// now gets the caption on one line through the team template.
async function toTeam(cfg, ph, url, caption) {
  const notify = require("./_notify.js");
  if (await notify.windowOpen(cfg, String(ph).replace(/\D/g, "").slice(-10))) {
    if (await waImage(ph, url, caption)) return true;
    return waText(ph, caption);
  }
  return notify.teamSend(cfg, ph, caption).catch(() => false);
}
async function waText(to, text) {
  const token = process.env.WA_CLOUD_TOKEN;
  const phoneId = String(process.env.WA_PHONE_ID_ALLOWLIST || "1237387512796539").split(",")[0].trim();
  if (!token || !phoneId || !to) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: "whatsapp", to: `91${to}`, text: { body: String(text).slice(0, 3500) } }),
    });
    return r.ok;
  } catch (e) { return false; }
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const gate = guard.cronAuth(req);
  if (!gate.ok) return res.status(401).json({ error: "unauthorized", note: gate.note });

  const cfg = guard.kvConfig();
  if (!cfg) return res.status(200).json({ ok: false, note: "kv not configured" });

  const now = q.now === "1";
  // Build a poster and send it to the owner on WhatsApp, and do nothing else:
  // do not queue it, do not publish it, do not mark the day as done, do not
  // put the topic in the history. Looking at something should not change it.
  // `preview` is already taken further down for the WhatsApp blurb.
  const previewOnly = q.preview === "1";
  const force = !!q.force || now || previewOnly;
  if (!force) {
    const en = await guard.kvCommand(cfg, ["GET", "dp:enabled"]).catch(() => ({}));
    if (String(en.result || "1") === "0") return res.status(200).json({ ok: true, skipped: "disabled" });
    // one poster per IST day
    const mark = await guard.kvCommand(cfg, ["SET", `dp:done:${daily.todayIst()}`, "1", "NX", "EX", "90000"]).catch(() => ({}));
    if (!mark || !mark.result) return res.status(200).json({ ok: true, skipped: "already generated today" });
  }

  const t0 = Date.now();
  let out;
  try {
    out = await daily.createDailyPost(cfg, { topic: q.topic || undefined, by: q.by || undefined, preview: previewOnly, queue: !now && !previewOnly, dueMs: now ? Date.now() : undefined });
  } catch (e) {
    console.error("cron-daily: build failed", e && e.message);
    if (!force) await guard.kvCommand(cfg, ["DEL", `dp:done:${daily.todayIst()}`]).catch(() => {});
    // The 7:10 run (vercel.json, ?retry=1) tries once more on its own; the
    // owner hears only when that one fails too, or when a person asked.
    const retryComing = !force && q.retry !== "1";
    const to = guard.ownerPhones()[0];
    if (to && !retryComing) await require("./_notify.js").teamSend(cfg, to, `❌ Daily poster generate avvaledu${q.retry === "1" ? " (rendu sarlu try chesam)" : ""}: ${(e && e.message) || "unknown"}. 'daily post now' tho malli try cheyandi.`);
    return res.status(500).json({ ok: false, error: (e && e.message) || "failed" });
  }

  const url = `${BASE}/api/media?id=${out.imgId}`;
  let published = null, storyOut = null, boosted = null;
  if (previewOnly) {
    const cap = `👀 *Preview only — idi ekkadiki veLLaledu.*\n${out.topic.h1}${out.hadImage ? "" : "\n⚠️ Photo raaledu — background matrame"}\n\n${out.caption}`.slice(0, 900);
    for (const ph of out.notify) await toTeam(cfg, ph, url, cap);
    return res.status(200).json({ ok: true, preview: true, imgId: out.imgId, topic: out.topic.key,
      headline: out.topic.h1, sub: out.topic.sub, hadImage: out.hadImage, sentTo: out.notify.length, ms: Date.now() - t0 });
  }
  if (now) {
    published = await admin.publishNow(cfg, { imgId: out.imgId, caption: out.caption, auto: true });
    // The story is its own 1080×1920 drawing, not the feed poster squeezed
    // into 9:16 — that crop cut the WhatsApp number off the right edge.
    if (published && published.ok && out.storyId) storyOut = await admin.publishNow(cfg, { imgId: out.storyId, story: true, auto: true }).catch(() => null);
    // No automatic boost. Until 20 Oct 2026 the day's poster was handed
    // straight to _boost.js and became a paid, geo-targeted
    // click-to-WhatsApp advertisement. The owner then asked for a doctor's
    // photograph on every poster, and NMC 9.2 bars an RMP's photograph where
    // the use is "self-advertisement, solicitation or promotional publicity".
    // Rather than drop the photograph, the owner chose to close the paid
    // route: a poster is now an ordinary post, and money goes behind one only
    // when a person picks it (Ads screen -> promote, or a planned campaign,
    // which Meta still creates PAUSED).
    if (published && published.ok) console.log(`cron-daily: posted now (${out.topic.key}) — no boost, by design`);
  } else if (out.storyId) {
    // queue the story 3 minutes after the feed post; cron-post handles story items
    await guard.kvCommand(cfg, ["LPUSH", "adm:queue", JSON.stringify({ imgId: out.storyId, story: true, due: out.due + 180000, by: out.by, tries: 0, auto: true, quiet: true })]).catch(() => {});
  }

  const when = admin.fmtIst(out.due);
  const preview = now
    ? (published && published.ok ? `✅ *Daily post live!* (${out.topic.h1})${published.fb ? " + 📘 FB" : ""}${storyOut && storyOut.ok ? " + 📸 Story" : ""}\n${published.link || ""}` : `❌ Publish fail: ${(published && published.msg) || "unknown"}`)
    : `🗓 *Today's auto post — ${out.topic.h1}*\nSchedule: ${when} → Instagram feed + story + Facebook.\n\nSkip cheyyalante: *unschedule 1* & *unschedule 2* · Topics: *daily topics*`;
  // The photograph comes from Gemini. When that key stops working — billing
  // declined, quota spent, the model withdrawn — the poster is still drawn and
  // still posted, just on a plain background, and the morning message said
  // nothing about it. The warning existed, but only on the preview path, which
  // is the one nobody uses daily. So the clinic could post a week of pictureless
  // posters and find out by noticing.
  const noPhoto = out.hadImage ? "" : "\n⚠️ Photo raaledu — background matrame. Gemini key / billing chudandi.";
  const caption = `${preview}${noPhoto}\n\n${out.caption}`.slice(0, 900);
  for (const ph of out.notify) await toTeam(cfg, ph, url, caption);
  return res.status(200).json({ ok: true, imgId: out.imgId, storyId: out.storyId || "", topic: out.topic.key, due: out.due, hadImage: out.hadImage, published, boosted, ms: Date.now() - t0 });
};
