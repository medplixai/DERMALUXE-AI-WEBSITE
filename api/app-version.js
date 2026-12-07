// /api/app-version — what the newest staff APK is.
//
// The app asks on every launch and tells the person when they are behind.
// Public on purpose: it carries a version number and a download link, nothing
// else, and the app has to reach it before anyone has logged in.
const LATEST = {
  version: "1.88.0",
  versionCode: 101,
  // Below this, the app is too old to trust — it nags until they update.
  minVersionCode: 6,
  url: "https://www.dermaluxe.ai/assets/app/DermaLuxe-Staff.apk",
  page: "https://www.dermaluxe.ai/staff-app.html",
  notes: "Kotha: ⏳ Staff contact cheyyani leads — Leads lo \"Contact avvanivi\" list, Dashboard lo Open → nokkithe nerugaa aa list ki. (1.87: 🌱 HT leads \"HT · ₹60k\" gurtu, call list lo paiki. 1.86: 💬 chat area pedda ga.) 📅 Ivala leads, 💬 Chats AI summary, 👀 Chadavali filter.",
};

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("Access-Control-Allow-Origin", "*");
  return res.status(200).json(Object.assign({ ok: true }, LATEST));
};
