// /api/app-version — what the newest staff APK is.
//
// The app asks on every launch and tells the person when they are behind.
// Public on purpose: it carries a version number and a download link, nothing
// else, and the app has to reach it before anyone has logged in.
const LATEST = {
  version: "1.77.0",
  versionCode: 87,
  // Below this, the app is too old to trust — it nags until they update.
  minVersionCode: 6,
  url: "https://www.dermaluxe.ai/assets/app/DermaLuxe-Staff.apk",
  page: "https://www.dermaluxe.ai/staff-app.html",
  notes: "Kotha: 💳 Students lo prathi payment kanipistundi — tappu entry ni owner ✖ cancel cheyochu (reason tho, record lo untundi). Fee kante ekkuva payment teesukodu. Discount % lo kuda (10%). Skin/Hair 15 rojulu, Skin+Hair 30 rojulu. Inbox lo full date, Ee roju / Ninna / Ee vaaram / date filter, chat text peddaga. Leads search box lo number automatic ga raadu. AI tho chat chesina andaru Leads 'Anni' lo.",
};

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("Access-Control-Allow-Origin", "*");
  return res.status(200).json(Object.assign({ ok: true }, LATEST));
};
