// /api/app-version — what the newest staff APK is.
//
// The app asks on every launch and tells the person when they are behind.
// Public on purpose: it carries a version number and a download link, nothing
// else, and the app has to reach it before anyone has logged in.
const LATEST = {
  version: "1.86.0",
  versionCode: 99,
  // Below this, the app is too old to trust — it nags until they update.
  minVersionCode: 6,
  url: "https://www.dermaluxe.ai/assets/app/DermaLuxe-Staff.apk",
  page: "https://www.dermaluxe.ai/staff-app.html",
  notes: "Kotha: 💬 Chat messages area pedda ga, scroll bar mandam ga. (1.85: 📝 Pending confirmation lo call tarvata Note button; 💬 chat summary ▾/▴.) 📅 Ivala leads nokkithe ivala vachina andaru (call ayinavi + inka cheyyanivi), call result tarvata lead ye list ki vellindo cheptundi. 💬 Chats — ivala enni chats/messages, prathi chat ki 📝 AI summary, 👀 staff chadivaro ledo (Chadavali filter), agent review fix. (1.82: paata follow-ups/ettaledu Ippude call lo.)",
};

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("Access-Control-Allow-Origin", "*");
  return res.status(200).json(Object.assign({ ok: true }, LATEST));
};
