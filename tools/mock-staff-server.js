// A stand-in for the staff API, for looking at staff.html without a login.
//
// The dashboard can only be opened by a real staff member with a real session,
// which makes the one thing we most need to look at — the screen itself — the
// hardest thing to reach. This serves the real staff.html against invented
// data so layout, paging and rendering can be checked locally. It is a
// development tool: it never runs on Vercel and it holds no real records.
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 4599);
const TOTAL = Number(process.env.LEADS || 640);
const PAGE = 200;

const CONCERNS = ["acne treatment", "hair fall", "pigmentation", "laser hair removal", "anti-ageing", "academy skin course", "hair transplant"];
const NAMES = ["Sita", "Ravi", "Latha", "Anil", "Meena", "Kiran", "Padma", "Suresh"];
const leads = [];
for (let i = 0; i < TOTAL; i++) {
  const ts = Date.now() - i * 2.5 * 3600000;
  const phone = "98" + String(76543210 + i).slice(-8);
  leads.push({
    ts, phone, name: NAMES[i % NAMES.length] + " " + (i + 1),
    concern: CONCERNS[i % CONCERNS.length],
    message: "Patient enquiry text that used to travel in full on every refresh. ".repeat(6),
    call_prep: i % 3 === 0 ? "Ask about previous treatments and any medication. ".repeat(4) : "",
    heat: i % 5 === 0 ? "hot" : i % 3 === 0 ? "warm" : "",
    type: ["whatsapp", "instagram", "web", "messenger"][i % 4],
    key: `${ts}|${phone}`,
    grade: ["A", "B", "C", "D", "B"][i % 5], score: [82, 58, 33, 12, 51][i % 5],
    village: ["Eluru", "Bhimavaram", "Vijayawada", "Hyderabad", "Tadepalligudem"][i % 5], km: [0, 60, 60, 330, 35][i % 5],
    since: i % 3 ? "6 nelalu" : "", prefers: i % 5 === 0 ? "Saturday evening" : "",
    why: [["Eluru — 0 km, daggare", "raavadaniki ready", "entakalam nundo chepparu: 6 nelalu"], ["Bhimavaram — 60 km", "alochistunnaru"], ["price matrame adigaru"], ["patient kaadu (job / sales / wrong number)"], ["ee vaaram lo"]][i % 5],
    intent: ["book_now", "considering", "price_only", "not_patient", "considering"][i % 5],
    next: [{ kind: "call", text: "Ippude call cheyandi 🔥" }, { kind: "ask", text: "Adagandi: eppudu raagalaru?" }, { kind: "video", text: "330 km — video consultation offer cheyandi" }, { kind: "skip", text: "Patient kaadu — vadileyandi" }, { kind: "book", text: "Slot pettandi — Saturday evening" }][i % 5],
    // The real server only puts "waiting" on a lead nobody has touched (status
    // new); every other status gets null. Every tenth new lead has waited five
    // hours, so the over-an-hour alarm on the card can be seen here (9 Nov).
    waiting: i % 5 === 0 ? (i % 10 === 5 ? 5 * 3600000 : 42 * 60000) : null,
    status: ["new", "contacted", "booked", "visited", "closed"][i % 5],
    notes: i % 4 === 0 ? [{ ts: ts + 600000, by: "Reception", text: "Called, asked to ring back" }] : [],
  });
  // Every seventh lead was rung and nobody picked up, as the real server
  // marks it (outcome noanswer, status contacted) — spread over weeks so the
  // "paata date paina" order of the Not-answering filter can be seen (11 Nov).
  if (i % 7 === 1) Object.assign(leads[leads.length - 1], { outcome: "noanswer", status: "contacted", lastCall: ts + 3600000, notes: [{ ts: ts + 3600000, by: "hemasri", text: "Call — ettaledu" }] });
}
const trim = (l) => Object.assign({}, l, {
  message: l.message.length > 300 ? l.message.slice(0, 300) + "…" : l.message,
  call_prep: l.call_prep.length > 200 ? l.call_prep.slice(0, 200) + "…" : l.call_prep,
});

const mockTpl = require("../api/consent.js").DRAFTS.map((t) => Object.assign({}, t, { version: 1, approved: null }));
const progressOf = (() => {
  // the real one, read straight out of api/academy.js so it cannot drift
  const src = fs.readFileSync(path.join(ROOT, "api", "academy.js"), "utf8");
  const m = src.match(/function progressOf\(s\) \{[\s\S]*?\n\}/);
  return eval("(" + m[0] + ")");
})();
const mockRef = { code: "DL5310", count: 2, unrewarded: 1, cameFrom: "", rows: [
  { phone: "9876500061", name: "Sita Rani", ts: Date.now() - 4 * 86400000, rewarded: null },
  { phone: "9876500062", name: "Ravi Kumar", ts: Date.now() - 20 * 86400000, rewarded: { ts: Date.now() - 19 * 86400000, by: "Sowmya", what: "20% off" } },
] };
const mockPvSet = { doctor: "auto", academy: "auto" };
const mockPv = [
  { id: "a1b2c3d4e5f60718", imgId: "pvseed1", topic: "hydrafacial", pillar: "tx", h1: "Hydrafacial glow in 30 minutes", te: "హైడ్రాఫేషియల్ — వెంటనే గ్లో", look: "macro", doctor: "Dr. Nikhitha Priyanka", hadImage: true, status: "posted", link: "https://instagram.com/p/x", by: "Owner", at: Date.now() - 86400000, postedAt: Date.now() - 80000000, caption: "Hydrafacial glow in 30 minutes\nCleanse · Exfoliate · Hydrate" },
];
const mockPostQ = [{ imgId: "q0", caption: "Repu podduna — laser hair removal offer", due: Date.now() + 5 * 3600000, kind: "post", tries: 0, by: "Owner" }];
const mockCns = [];
const mockStage = { stage: "", stageAt: 0, stageBy: "", stageNote: "", stageLog: [] };
// Pretend the hospital bridge is configured and two leads did not get through.
const mockHms = { ok: true, connected: true, host: "clinic.medicare-hms.in", tenant: "dlx-eluru", hasKey: true,
  portalUrl: "", bookingUrl: "", missing: [], waiting: 2, oldest: Date.now() - 5 * 3600000,
  sample: [{ name: "Ravi Kumar", phone: "0045", ts: Date.now() - 5 * 3600000 }, { name: "Sita", phone: "0061", ts: Date.now() - 2 * 3600000 }], last: null };
const CAPS = ["leads.view", "leads.edit", "appts.view", "appts.edit", "academy.view", "academy.edit",
  "posts.view", "reviews.view", "reports.view", "money.view", "money.bill", "money.expense", "stock.view", "stock.edit", "attend.manage", "consent.take", "pkg.log", "ai.use", "msg.send", "team.manage", "settings.manage"];

// "❌ WhatsApp cheraledu" (api/_wafail.js, 21 Nov): two leads and one chat
// whose last message failed — one on Meta billing, one on a shut window.
const mockFail = {
  [leads[1].phone]: { ts: Date.now() - 14 * 3600000, code: 131042, title: "Business eligibility payment issue", why: "Meta billing problem" },
  [leads[3].phone]: { ts: Date.now() - 3 * 3600000, code: 131047, title: "Re-engagement message", why: "24 gantala window close" },
  "9876543210": { ts: Date.now() - 11 * 60000, code: 131042, title: "Business eligibility payment issue", why: "Meta billing problem" },
};
function page(offset) {
  const from = Math.max(0, offset | 0);
  const slice = leads.slice(from, from + PAGE).map(trim).map((l) => (mockFail[l.phone] ? Object.assign({}, l, { wa_fail: mockFail[l.phone] }) : l));
  return { leads: slice, leadsTotal: leads.length, offset: from, more: from + slice.length < leads.length };
}
function data() {
  const p = page(0);
  return {
    ok: true,
    me: { phone: "9010427777", name: "Owner (mock)", role: "owner", caps: ["*"], roleLabel: "Owner" },
    roles: { owner: { label: "Owner", te: "ఓనర్", caps: ["*"] } },
    capList: CAPS, capTe: {}, capGroups: [],
    leads: p.leads, leadsTotal: p.leadsTotal, leadsMore: p.more, leadPage: PAGE,
    statuses: ["new", "contacted", "booked", "visited", "closed"],
    appts: [{ ph: "9876543210", name: "Sita 1", at: Date.now() + 3600000, concern: "acne", id: "x1" }],
    // Visits of the last 30 days, as api/staff.js sends them (11 Nov, point 2):
    // three with a doctor, one with a therapist, one nobody was assigned to.
    apptsDone: [
      { id: "d1", ph: "9876543215", name: "Kiran", at: Date.now() - 2 * 3600000, concern: "Acne follow-up", staffName: "Dr. Nikhitha", doc: true, status: "done" },
      { id: "d2", ph: "9876543211", name: "Ravi Teja", at: Date.now() - 86400000, concern: "PRP", staffName: "Dr. Sai Divija", doc: true, status: "done" },
      { id: "d3", ph: "9876543214", name: "Padma", at: Date.now() - 3 * 86400000, concern: "Laser — face", staffName: "Dr. Nikhitha", doc: true, status: "done" },
      { id: "d4", ph: "9876543216", name: "Meena", at: Date.now() - 2 * 86400000, concern: "Chemical peel", staffName: "Latha (therapist)", doc: false, status: "done" },
      { id: "d5", ph: "9876543217", name: "Suresh", at: Date.now() - 5 * 86400000, concern: "Hair fall", staffName: "", doc: false, status: "done" },
    ],
    // Only the current batch's students (Rekha); Rama is Batch #1 (11 Nov, point 5).
    academy: { booked: 1, left: 9, leads: p.leads.filter((l) => /^academy/i.test(l.concern)) },
    today: null, queue: [], dailyOn: true, reviews: [], team: {}, owners: ["9010427777"], ts: Date.now(),
    // The sidebar's Patients / Students numbers come with the first load (11 Nov, point 4).
    counts: { patients: 8, students: 4 },   // the same four the academy list returns
  };
}

let mockMoved = 0;
let mockStStatus = {};
const mockStExtra = {};  // discount / attendance the dashboard set on a mock student   // the last status the dashboard set on DLA002, so a re-render shows it
const M = 60000;
const mockIb = [
  { phone: "9876543210", name: "Lakshmi Priya", unread: 2, human: null, open: true, msgs: [
    { dir: "in", text: "Hi, naaku face meeda pigmentation undi. Treatment undha?", ts: Date.now() - 42 * M },
    { dir: "out", by: "ai", text: "Namaste Lakshmi garu 🙏 Avunu, PICO laser & peels tho pigmentation ki chala manchi results vastayi. Doctor consultation lo mee skin chusi correct plan chepptaru. Ee week lo eppudu vilu avutundi?", ts: Date.now() - 41 * M },
    { dir: "in", text: "Price entha avutundi?", ts: Date.now() - 12 * M },
    { dir: "out", by: "ai", text: "Price doctor mee skin chusina tarvata chepptaru andi — prathi patient ki plan veru. Consultation book cheyamantara? Saturday 5 PM slot undi 😊", ts: Date.now() - 11 * M },
    { dir: "in", text: "Konchem discount istara? Naa friend kuda vastundi", ts: Date.now() - 3 * M },
  ] },
  { phone: "9876500223", name: "Ravi Teja", unread: 0, human: { by: "Sowmya", ts: Date.now() - 50 * M }, open: true, msgs: [
    { dir: "in", text: "Hair fall ekkuva ga undi, PRP cheyinchukovali", ts: Date.now() - 3 * 60 * M },
    { dir: "out", by: "ai", text: "PRP gurinchi adiginanduku thanks 🙏 Doctor scalp check chesi enni sittings kavalo chepptaru.", ts: Date.now() - 179 * M },
    { dir: "out", by: "Sowmya", text: "Ravi garu, nenu Sowmya from DermaLuxe. Repu 11 AM ki Dr. Sai Divija available. Book cheyana?", ts: Date.now() - 50 * M },
    { dir: "in", text: "Ok book cheyandi 👍", ts: Date.now() - 45 * M },
  ] },
  { phone: "9876500311", name: "Anusha", unread: 0, human: null, open: false, msgs: [
    { dir: "in", text: "Academy course fees entha?", ts: Date.now() - 30 * 60 * M },
    { dir: "out", by: "ai", text: "Skin Care course ₹49,999 (launch offer). Batch 20 Oct nundi, 10 seats matrame 🎓", ts: Date.now() - 30 * 60 * M + M },
  ] },
];
// The real triage over the invented chats, so this screen shows what the
// live one will — a held chat the patient wrote back to, a stuck one, a booked one.
const MOCK_LEAD = { "9876543210": { status: "new", concern: "Pigmentation" }, "9876500223": { status: "booked", slot: "Repu 11 AM", concern: "Hair fall – PRP" }, "9876500311": { status: "new", concern: "Academy course enquiry" } };
const MOCK_QUAL = { "9876543210": { grade: "A", score: 82, village: "Eluru", km: 0 }, "9876500223": { grade: "B", score: 64, village: "Bhimavaram", km: 38 }, "9876500311": { grade: "C", score: 40 } };
function ibRows() {
  const triage = require(path.join(__dirname, "..", "api", "_triage.js")), goal = require(path.join(__dirname, "..", "api", "_goal.js"));
  const rows = mockIb.map((t) => {
    const last = t.msgs[t.msgs.length - 1], lastIn = t.msgs.filter((m) => m.dir === "in").pop(), lastHum = t.msgs.filter((m) => m.dir === "out" && m.by !== "ai").pop();
    const lead = MOCK_LEAD[t.phone] || {}, q = MOCK_QUAL[t.phone] || {};
    const row = { phone: t.phone, name: t.name, last: last.text, lastDir: last.dir, lastBy: last.by || "", ts: last.ts, unread: t.unread, human: t.human, open: t.open,
      lastIn: lastIn ? lastIn.ts : 0, lastInText: lastIn ? lastIn.text : "", lastHuman: lastHum ? lastHum.ts : 0, grade: q.grade, score: q.score, village: q.village, km: q.km,
      concern: lead.concern || "", leadStatus: lead.status || "", goal: goal.goalFor({ concern: lead.concern || "", status: lead.status, km: q.km, name: t.name, slot: lead.slot }).label,
      waFail: mockFail[t.phone] || undefined };
    return Object.assign(row, triage.triage(row, lead, Date.now()));
  });
  return rows.sort(triage.order);
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json" };

http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

  if (u.pathname === "/api/staff") {
    const a = u.searchParams.get("a") || "";
    if (a === "data") return send(200, data());
    if (a === "leads") return send(200, Object.assign({ ok: true }, page(Number(u.searchParams.get("offset") || 0))));
    if (a === "storage") return send(200, {
      ok: true, cached: false, keys: 41230, leads: leads.length, appts: 12,
      photos: { photos: 412, inBlob: 380, inKv: 0, legacy: 32, bytes: 104857600, blobOn: true, encrypted: true, partial: false },
      at: Date.now(),
    });
    if (a === "storage-move") return send(200, { ok: true, moved: 12, skipped: 0, failed: 0, freedBytes: 3145728, done: true });
    if (a === "panel") return send(200, { health: { dbCheckAt: Date.now() - 23 * 60000, reviewAsks: [{ ts: Date.now() - 2 * 86400000, day: "2026-09-15", sent: 3 }, { ts: Date.now() - 86400000, day: "2026-09-16", sent: 2 }] },
      ok: true,
      roles: { owner: { label: "Owner", te: "ఓనర్", caps: ["*"], builtin: true }, reception: { label: "Reception", te: "రిసెప్షన్", caps: ["leads.view", "leads.edit", "appts.view", "appts.edit", "msg.send"], builtin: true } },
      capList: CAPS, capTe: {}, capGroups: [{ key: "leads", label: "Leads", caps: ["leads.view", "leads.edit"] }],
      people: [
        { phone: "9876500001", name: "Sowmya", role: "reception", caps: ["leads.view", "leads.edit"], lastLogin: Date.now() - 3600000, hasPwd: true, tempPwd: false },
        { phone: "9876500002", name: "Latha", role: "reception", caps: ["leads.view"], lastLogin: Date.now() - 86400000 * 3, hasPwd: true, tempPwd: true },
        { phone: "9876500003", name: "Kiran", role: "reception", caps: [], lastLogin: null, hasPwd: false, off: true },
      ],
      owners: [{ phone: "9010427777", lastLogin: Date.now() - 600000 }],
      passwordSet: true, audit: [{ ts: Date.now() - 120000, by: "Owner", phone: "9010427777", what: "AI Office: message → 9876543210 (message)" }],
      me: { phone: "9010427777", name: "Owner (mock)", role: "owner", caps: ["*"] },
    });
    if (a === "login" || a === "verify") return send(200, { ok: true, token: "mock.token" });
    if (a === "wa-retry") {
      let body = ""; req.on("data", (c) => (body += c));
      return req.on("end", () => {
        const b2 = (() => { try { return JSON.parse(body || "{}"); } catch (e) { return {}; } })();
        const f = mockFail[String(b2.phone || "")];
        if (!f) return send(409, { error: "Ee number ki fail ayina message ledu — chivari message cherindi" });
        if (f.retried) return send(409, { error: "30 nimishala lopu already malli pampam — receipt kosam aagandi" });
        f.retried = { ts: Date.now(), by: "Owner (mock)", via: f.code === 131047 ? "template" : "same" };
        return send(200, { ok: true, via: f.retried.via });
      });
    }
    if (a === "lead-add") {
      let body = ""; req.on("data", (c) => (body += c));
      return req.on("end", () => {
        const b2 = (() => { try { return JSON.parse(body || "{}"); } catch (e) { return {}; } })();
        const ph = String(b2.phone || "").replace(/\D/g, "").slice(-10);
        // one number is already in the list, so the duplicate path can be seen
        if (ph === "9876543210" && !b2.anyway) {
          return send(409, { error: "Ee number 6 Aug na already vachindi (Sita Rani). Malli add cheyyala?" });
        }
        const lead = { ts: Date.now(), name: b2.name, phone: ph, src: b2.src, type: b2.src,
          age: b2.age || "", gender: b2.gender || "",
          concern: b2.concern || "", message: b2.message || "", heat: b2.heat || "warm",
          status: b2.status || "new", notes: b2.message ? [{ ts: Date.now(), by: "Owner", text: b2.message }] : [],
          call_prep: "", key: Date.now() + "|" + ph };
        leads.unshift(lead);
        return send(200, { ok: true, lead, key: lead.key, synced: true });
      });
    }
    return send(200, { ok: true });
  }
  if (u.pathname === "/api/kvrestore") {
    const a = u.searchParams.get("a") || "list";
    if (a === "list") return send(200, { ok: true, last: { day: "2026-09-14", keys: 154, bytes: 81000 },
      backups: ["2026-09-14","2026-09-13","2026-09-12"].map((d) => ({ day: d, bytes: 81000, at: new Date().toISOString() })) });
    if (a === "run") return send(200, { ok: true, day: "2026-09-14", keys: 154, bytes: 81000 });
    if (a === "peek") return send(200, { ok: true, day: "2026-09-14", keys: 154, leads: 0, byType: { string: 140, list: 6, hash: 5, set: 3 } });
    if (a === "restore") return send(200, { ok: true, day: "2026-09-14", keys: 154 });
    return send(200, { ok: true });
  }
  if (u.pathname === "/api/kvmove") {
    const a = u.searchParams.get("a") || "status";
    if (a === "status") return send(200, { ok: true, from: 4180, to: mockMoved, cursor: "0", live: "redis (america)" });
    if (a === "copy") { mockMoved = Math.min(4180, mockMoved + 200); return send(200, { ok: true, moved: 200, skipped: 0, done: mockMoved >= 4180 }); }
    return send(200, { ok: true });
  }
  if (u.pathname === "/api/hms") {  // hms-mock
    const a = u.searchParams.get("a") || "status";
    if (a === "status") return send(200, mockHms);
    let body = ""; req.on("data", (c) => (body += c)); return req.on("end", () => {
      if (a === "test") { mockHms.last = { at: Date.now(), ms: 212, ok: true, by: "Owner" }; return send(200, { ok: true, ms: 212 }); }
      if (a === "retry") { const n = mockHms.waiting; mockHms.waiting = 0; mockHms.sample = []; return send(200, { ok: true, sent: n, failed: 0, waiting: 0 }); }
      return send(400, { error: "Unknown action" });
    });
  }
  if (u.pathname === "/api/insights" && u.searchParams.get("a") === "command") {  // the owner dashboard, invented
    const day = (i) => new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    return send(200, { ok: true, ts: Date.now(), day: day(0),
      today: { leads: 14, adLeads: 9, slots: 5, came: 3, noshow: 1 }, yday: { leads: 36, adLeads: 23, slots: 9, came: 6, noshow: 2 }, avg: { leads: 26.4, adLeads: 12.1, slots: 7, came: 4.3, noshow: 2.1 },
      money: { any: true, today: 18500, yday: 42300, avg: 31200, week: 218400 },
      trend: Array.from({ length: 14 }, (_, i) => ({ day: day(13 - i), leads: [32, 25, 11, 21, 41, 31, 41, 16, 13, 22, 12, 4, 3, 39][i], ad: 10, came: [4, 3, 2, 3, 6, 4, 5, 2, 2, 3, 2, 0, 0, 5][i] })),
      funnel: { now: { leads: 142, reached: 118, slot: 59, came: 29 }, prev: { leads: 155, reached: 120, slot: 52, came: 30 },
        rows: [{ step: "reached", label: "Lead → call/chat lo reach", now: 83, prev: 77 }, { step: "slot", label: "Reach → slot fix", now: 50, prev: 43 }, { step: "came", label: "Slot → clinic ki vacharu", now: 49, prev: 58 }],
        leak: { step: "came", label: "Slot → clinic ki vacharu", now: 49, prev: 58 } },
      confirmEffect: { confirmed: 4, confirmedCame: 4, unconfirmed: 28, unconfirmedCame: 10 },
      say: [{ level: "bad", text: "AI slots: confirm call chesinavi 4/4 vacharu, cheyyanivi 10/28 matrame. 6 slots ki ippude call cheyyandi." },
        { level: "info", text: "Ee varam ekkuva leak: \"Slot → clinic ki vacharu\" — 49% (gata varam 58%)." },
        { level: "ok", text: "Best ad (14 rojulu): \"✨ A NEW HAIRLINE. A NEW CONFIDENCE!…\" — 15 chats, 6 slots, 3 vacharu." },
        { level: "warn", text: "\"Coconut oil does not stop hair fall…\" — 12 chats, okka slot kuda raaledu. Budget taggiddama?" }],
      todo: [{ key: "confirm", n: 6, text: "AI ichina slots ki confirm call", why: "Confirm chesinavi 100% vacharu, cheyyanivi 36% matrame", tab: "leads", list: ["Ravi · Thu 5:00 pm", "Latha · Thu 6:30 pm", "Kiran · Fri 11:00 am"] },
        { key: "waiting", n: 4, text: "1 ganta paiga evaru touch cheyyani leads", why: "Mundu call chesina lead lo booking chala ekkuva", tab: "leads", list: ["Sita · 3 gantalu", "Anil · 2 gantalu"] },
        { key: "unmarked", n: 9, text: "Time ayipoyina appointments — vacharo ledo mark cheyyali", why: "Mark cheyyakapothe ye ad nunchi patients vastunnaro lekka tappu", tab: "leads", list: ["Bhama · Tue 5:00 pm"] },
        { key: "retry", n: 37, text: "Ettaledu — malli call cheyyali", why: "Okka sare try chesi vadilesinavi chala unnayi", tab: "leads", list: ["Padma", "Suresh", "Meena"] },
        { key: "stock", n: 2, text: "Stock takkuva unna items", why: "Ayipothe treatment aagutundi", tab: "stock", list: ["Sunscreen 50", "PRP kit"] }],
      ads: [{ ad: "1", name: "✨ A NEW HAIRLINE. A NEW CONFIDENCE! 🔥", chats: 15, slot: 6, came: 3, slotRate: 40, cameRate: 20 },
        { ad: "2", name: "Shaving. Waxing. Repeat. 😮‍💨 Tired yet?", chats: 32, slot: 9, came: 4, slotRate: 28, cameRate: 13 },
        { ad: "3", name: "Coconut oil does not stop hair fall", chats: 12, slot: 0, came: 0, slotRate: 0, cameRate: 0 }],
      sources: [{ src: "Ads", leads: 70, slot: 25, came: 12 }, { src: "WhatsApp (direct)", leads: 52, slot: 24, came: 13 }, { src: "Instagram", leads: 20, slot: 10, came: 4 }],
      concerns: [{ k: "Hair", n: 51 }, { k: "Laser hair removal", n: 30 }, { k: "Skin / glow", n: 28 }, { k: "Hair transplant", n: 14 }],
      team: [{ name: "hemasri", called: 22, untouched: 3, booked: 4, assigned: 18 }, { name: "Sowmya", called: 9, untouched: 0, booked: 1, assigned: 6 }],
      health: [{ level: "ok", text: "AI agent nadustondi" }, { level: "warn", text: "Chivari ad chat 3 gantala kritham — ads balance chudandi" }, { level: "ok", text: "Database, hourly jobs saripotunnayi" }, { level: "ok", text: "Ivala WhatsApp: 212 cherayi, 4 cheraledu" }] });
  }
  if (u.pathname === "/api/insights") {  // insights-mock
    return send(200, { ok: true, days: 30, since: Date.now() - 30 * 86400000,
      money: { collected: 284000, billed: 341000, outstanding: 57000, openCount: 9, byMode: { cash: 96000, upi: 171000, card: 17000, other: 0 }, spark: [], payers: 63 },
      funnel: { leads: 212, contacted: 168, booked: 74, firstReplyMins: 9, firstReplyCount: 168 },
      sources: [{ name: "whatsapp", leads: 96, booked: 41, revenue: 148000 }, { name: "instagram", leads: 71, booked: 22, revenue: 86000 }, { name: "web", leads: 45, booked: 11, revenue: 50000 }],
      treatments: [{ name: "Laser — full face", count: 31, value: 118000 }, { name: "PRP hair therapy", count: 22, value: 84000 }],
      patients: { total: 148, repeats: 52, repeatRate: 35 } });
  }
  if (u.pathname === "/api/ads") {  // ads-mock
    const a = u.searchParams.get("a") || "overview";
    // Marketing growth runs the real _growth.js over invented leads: two
    // Instagram boosts (one that ran out two days ago), one of our own ads,
    // organic WhatsApp, the desk, and job seekers drawn apart.
    if (a === "growth") {
      const G = require(path.join(__dirname, "..", "api", "_growth.js"));
      const now = Date.now(), H = 3600000, L = [], st = {};
      let k = 0;
      const add = (ago, x) => { const l = Object.assign({ ts: now - ago, phone: "98480" + String(10000 + (++k)), type: "whatsapp", concern: "hair fall" }, x); L.push(l); return l; };
      const C = ["hair fall", "acne", "pigmentation", "laser hair removal", "hair transplant"];
      for (let d = 0; d < 14; d++) {
        for (let i = 0; i < (d >= 2 ? 6 : 0); i++) { const l = add(d * 24 * H + (9 + i * 2) * H, { ad_id: "120214000001", ad_src: "ad", ad_headline: "api.whatsapp.com", ad_body: "Hair fall ki doctor consultation — Eluru", ad_thumb: "/assets/favicon.png", ad_url: "https://www.instagram.com/p/DQx1/", concern: C[i % 2], km: i === 5 ? 220 : 8 }); if (i < 2) st[`${l.ts}|${l.phone}`] = i ? "booked" : "visited"; }
        for (let i = 0; i < 3; i++) { const l = add(d * 24 * H + (11 + i * 3) * H, { ad_id: "120214000002", ad_src: "ad", ad_headline: "api.whatsapp.com", ad_body: "Acne, marks & pigmentation — dermatologist", ad_thumb: "/no-such-picture.jpg", concern: C[1 + i % 2], km: 12 }); if (!i && d % 2) st[`${l.ts}|${l.phone}`] = "booked"; }
        for (let i = 0; i < 4; i++) add(d * 24 * H + (10 + i * 2) * H, { concern: C[i % 5] });
        if (d % 3 === 0) add(d * 24 * H + 12 * H, { type: "walkin", concern: "acne" });
        if (d % 2 === 0) add(d * 24 * H + 15 * H, { type: "job", concern: "Beauty therapist job" });
        if (d % 4 === 1) add(d * 24 * H + 18 * H, { type: "ig_comment", concern: "" });
      }
      const ours = null, inWin = L.filter((l) => l.ts >= now - 14 * 24 * H);
      const ads = G.adRows(inWin, st, { now, ours, paid: { "120214000002": { rupees: 3000 } } });
      const mix = {}; for (const l of inWin) { const c = G.channelOf(l, ours); mix[c] = (mix[c] || 0) + 1; }
      return send(200, { ok: true, days: 14, connected: false, canChange: true, labels: G.LABEL, channels: G.CHANNELS,
        flow: G.flow(L, st, { now, days: 14, ours }), ads, winner: G.winner(ads), mix, quiet: G.quietAds(ads).map((x) => x.id),
        drop: { today: 3, avg: 11.4, pct: 74, by: 15 }, rhythm: G.rhythm(inWin), concerns: G.concernMix(inWin, st, ours), audience: { age: [], place: [] } });
    }
    if (a === "boostspend") return send(200, { ok: true });
    if (a === "overview") return send(200, { ok: true, connected: true, days: 30, target: 300, canChange: true,
      tokenName: "META_ADS_TOKEN", accountId: "2110247062961086",
      account: { name: "DermaLuxe", currency: "INR", active: true, spend: 120860, impressions: 2000000, reach: 500000, results: 1863, costEach: 65, capLeft: 9140 },
      today: { spend: 2962, impressions: 102786 },
      ours: { leads: 96, booked: 41, came: 12, revenue: 386000, people: 96 },
      joined: { spend: 120860, costPerLead: 1259, costPerBooked: 2948, costPerCame: 10072, revenue: 386000, back: 319 },
      campaigns: [
        { id: "111", name: "Laser — Eluru radius", objective: "MESSAGES", status: "ACTIVE", running: true, daily: 2000, spend: 18919, impressions: 246595, reach: 246595, results: 960, costEach: 20, verdict: { tone: "good", text: "Chala baagundi — okko సంభాషణ ₹20. Budget penchavachu" } },
        { id: "222", name: "Hair transplant — awareness", objective: "MESSAGES", status: "ACTIVE", running: true, daily: 800, spend: 7595, impressions: 99970, reach: 99970, results: 176, costEach: 43, verdict: { tone: "good", text: "Baagundi — okko సంభాషణ ₹43" } },
        { id: "333", name: "Bridal package", objective: "ENGAGEMENT", status: "ACTIVE", running: true, daily: 500, spend: 7390, impressions: 150079, reach: 150079, results: 10, costEach: 739, verdict: { tone: "bad", text: "Chala kharidu — okko సంభాషణ ₹739. Aapeyyadam manchidi" } },
      ] });
    let body = ""; req.on("data", (c) => (body += c)); return req.on("end", () => send(200, { ok: true }));
  }
  if (u.pathname === "/api/poster") {  // poster-mock: saved daily posters
    const a = u.searchParams.get("a") || "list";
    if (a === "topics") return send(200, { ok: true, topics: [
      { key: "acad-seats", h1: "Ten seats. One batch.", pillar: "academy" }, { key: "acad-who", h1: "Beautician? Nurse? Fresher?", pillar: "academy" },
      { key: "hydrafacial", h1: "Hydrafacial glow in 30 minutes", pillar: "tx" }, { key: "hair-fall", h1: "Hair fall? Find the cause first", pillar: "edu" } ] });
    if (a === "list") return setTimeout(() => send(200, { ok: true, keepDays: 14, posters: mockPv }), 900);
    if (a === "settings" && req.method === "GET") return send(200, Object.assign({ ok: true, canChange: true, doctors: [{ key: "nikhitha", name: "Dr. Nikhitha Priyanka" }, { key: "meghana", name: "Dr. Meghana Valeti" }, { key: "sai", name: "Dr. Sai Divija" }], campaign: { on: true, left: 6, offerDays: 11, batchDays: 31 } }, mockPvSet));
    let body = ""; req.on("data", (c) => (body += c)); return req.on("end", () => {
      const b2 = (() => { try { return JSON.parse(body || "{}"); } catch (e) { return {}; } })();
      if (a === "settings") { if (b2.doctor) mockPvSet.doctor = b2.doctor; if (b2.academy) mockPvSet.academy = b2.academy;
        return send(200, Object.assign({ ok: true, canChange: true, doctors: [{ key: "nikhitha", name: "Dr. Nikhitha Priyanka" }, { key: "meghana", name: "Dr. Meghana Valeti" }, { key: "sai", name: "Dr. Sai Divija" }], campaign: { on: mockPvSet.academy !== "off", left: 6, offerDays: 11, batchDays: 31 } }, mockPvSet)); }
      const row = mockPv.find((x) => x.id === b2.id);
      const fresh = (extra) => Object.assign({ imgId: "pv" + Date.now(), topic: "acad-seats", pillar: "academy", h1: "Ten seats. One batch.", te: "పది సీట్లు మాత్రమే",
        look: ["daylight", "golden", "macro", "studio"][mockPv.length % 4], doctor: "Dr. Meghana Valeti", hadImage: true, by: "Owner (mock)", at: Date.now(),
        caption: "Ten seats. One batch.\nపది సీట్లు మాత్రమే\n\nDermaLuxe Academy, Eluru — hands-on training.\n📲 WhatsApp *ACADEMY* to 99591 34666" }, extra);
      if (a === "create") return setTimeout(() => { const r = fresh({ id: Math.random().toString(16).slice(2, 18).padEnd(16, "0"), status: "draft", note: b2.note || "" }); mockPv.unshift(r); send(200, { ok: true, poster: r }); }, 3000);
      if (!row) return send(404, { error: "Aa poster dorakaledu" });
      if (a === "regenerate") return setTimeout(() => { Object.assign(row, fresh({ note: b2.note || "", redone: (row.redone || 0) + 1 })); send(200, { ok: true, poster: row }); }, 3000);
      if (a === "post") { Object.assign(row, { status: "posted", link: "https://instagram.com/p/mock", postedAt: Date.now() }); return send(200, { ok: true, poster: row }); }
      if (a === "schedule") { Object.assign(row, { status: "scheduled", due: Date.now() + 20 * 3600000 }); return send(200, { ok: true, poster: row }); }
      if (a === "remove") { mockPv.splice(mockPv.indexOf(row), 1); return send(200, { ok: true }); }
      return send(400, { error: "Unknown action" });
    });
  }
  if (u.pathname === "/api/media" && /^pv/.test(u.searchParams.get("id") || "")) {  // the preview picture
    res.writeHead(200, { "Content-Type": "image/jpeg" });
    return res.end(require("fs").readFileSync(require("path").join(__dirname, "fixtures", "poster-sample.jpg")));
  }
  if (u.pathname === "/api/post") {  // post-mock
    const a = u.searchParams.get("a") || "list";
    if (a === "list") return send(200, { ok: true, canPost: true, account: "@dermaluxe.ai", crossPosts: true,
      queue: mockPostQ,
      posted: [
        { id: "ig1", imgId: "p1", caption: "Hydrafacial — instant glow, zero downtime ✨", kind: "post", link: "https://instagram.com/p/abc", fb: true, at: Date.now() - 20 * 3600000, by: "Owner" },
        { id: "ig2", imgId: "p2", caption: "PRP hair therapy — mee sonta raktham nunchi", kind: "reel", link: "https://instagram.com/reel/def", fb: false, at: Date.now() - 3 * 86400000, by: "Sowmya" },
      ] });
    let body = ""; req.on("data", (c) => (body += c)); return req.on("end", () => {
      const b2 = (() => { try { return JSON.parse(body || "{}"); } catch (e) { return {}; } })();
      if (a === "create") {
        if (b2.due) { mockPostQ.push({ imgId: "q" + (mockPostQ.length + 1), caption: b2.caption, due: b2.due, kind: "post", tries: 0, by: "Owner (mock)" }); return send(200, { ok: true, scheduled: true, due: b2.due }); }
        return send(200, { ok: true, link: "https://instagram.com/p/new", fb: true, id: "ig_new" });
      }
      if (a === "cancel") { const i = mockPostQ.findIndex((x) => x.imgId === b2.imgId); if (i < 0) return send(404, { error: "Aa post queue lo ledu" }); mockPostQ.splice(i, 1); return send(200, { ok: true }); }
      return send(400, { error: "Unknown action" });
    });
  }
  if (u.pathname === "/api/referral") {  // referral-mock
    const a = u.searchParams.get("a") || "of";
    if (a === "of") return send(200, Object.assign({ ok: true, canSend: true, canEdit: true, offer: "20% off next sitting" }, mockRef));
    if (a === "board") return send(200, { ok: true, offer: "20% off next sitting", total: 5, owed: 2, rows: [
      { phone: "9876543210", code: "DL5310", n: 3, owed: 2, last: { ts: Date.now() - 86400000 }, names: ["Sita Rani", "Ravi Kumar"] },
      { phone: "9876500045", code: "DL2277", n: 2, owed: 0, last: { ts: Date.now() - 5 * 86400000 }, names: ["Padma"] },
    ] });
    let body = ""; req.on("data", (c) => (body += c)); return req.on("end", () => {
      const b2 = (() => { try { return JSON.parse(body || "{}"); } catch (e) { return {}; } })();
      if (a === "send") return send(200, { ok: true, code: mockRef.code, via: "message" });
      if (a === "reward") { const r = mockRef.rows.find((x) => x.phone === b2.brought); if (r) r.rewarded = { ts: Date.now(), by: "Owner (mock)", what: b2.what }; mockRef.unrewarded = mockRef.rows.filter((x) => !x.rewarded).length; return send(200, { ok: true }); }
      if (a === "unreward") { const r = mockRef.rows.find((x) => x.phone === b2.brought); if (r) r.rewarded = null; mockRef.unrewarded = mockRef.rows.filter((x) => !x.rewarded).length; return send(200, { ok: true }); }
      if (a === "redeem") { if (!/^DL\d{4}$/.test(String(b2.code || "").toUpperCase())) return send(400, { error: "Aa code dorakaledu — malli chudandi" }); return send(200, { ok: true, owner: "9876500045", code: String(b2.code).toUpperCase() }); }
      return send(400, { error: "Unknown action" });
    });
  }
  if (u.pathname === "/api/consent") {  // consent-mock
    const a = u.searchParams.get("a") || "templates";
    if (a === "templates") return send(200, { ok: true, canApprove: true, canTake: true,
      templates: mockTpl.map((t) => ({ id: t.id, name: t.name, version: t.version, approved: t.approved, body: t.body })) });
    if (a === "of") return send(200, { ok: true, rows: mockCns.slice().sort((x, y) => y.signedAt - x.signedAt) });
    if (a === "sig") { res.writeHead(200, { "Content-Type": "image/png" }); return res.end(Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")); }
    let body = ""; req.on("data", (c) => (body += c)); return req.on("end", () => {
      const b = (() => { try { return JSON.parse(body || "{}"); } catch (e) { return {}; } })();
      const t = mockTpl.find((x) => x.id === (b.id || b.templateId));
      if (a === "approve") { t.approved = { by: "Owner", ts: Date.now() }; return send(200, { ok: true, templates: mockTpl }); }
      if (a === "edit-template") { t.body = String(b.body || t.body); t.version++; t.approved = null; return send(200, { ok: true, templates: mockTpl }); }
      if (a === "sign") {
        if (!t.approved) return send(400, { error: "Ee consent maatalaki inka doctor approval ledu — mundu approve cheyyandi" });
        if (!b.agreed) return send(400, { error: "Patient ophukunnaru ani tick cheyyandi" });
        const c = { id: "c" + (mockCns.length + 1), phone: b.phone, name: b.name, templateId: t.id, templateName: t.name,
          templateVersion: t.version, body: t.body, signedAt: Date.now(), takenBy: "Owner", hasSig: !!b.signature,
          approvedWording: t.approved, withdrawn: null };
        mockCns.push(c); return send(200, { ok: true, consent: c });
      }
      if (a === "withdraw") {
        const c = mockCns.find((x) => x.id === b.id);
        if (!c) return send(404, { error: "dorakaledu" });
        if (c.withdrawn) return send(400, { error: "Idi ippatike venakki teesukunnaru" });
        c.withdrawn = { ts: Date.now(), by: "Owner", reason: String(b.reason || "") };
        return send(200, { ok: true });
      }
      return send(400, { error: "Unknown action" });
    });
  }
  if (u.pathname === "/api/schedule") {  // schedule-mock: a day with three doctors and a waitlist
    const a = u.searchParams.get("a") || "day";
    const istDayS = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
    const day = u.searchParams.get("day") || istDayS(Date.now());
    const at = (h, m) => new Date(day + "T" + String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":00+05:30").getTime();
    const tm = (ts) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ts));
    const team = [{ phone: "9000000001", name: "Dr. Nikhitha", role: "doctor" }, { phone: "9000000002", name: "Dr. Sai Divija", role: "doctor" }, { phone: "9000000003", name: "Latha (therapist)", role: "therapist" }, { phone: "9000000004", name: "Sowmya", role: "reception" }];
    if (!global.mockSch) global.mockSch = [
      ["Lakshmi Priya", 10, 0, 30, "9000000001", "Consultation", "booked", true], ["Ravi Teja", 10, 30, 45, "9000000002", "PRP", "arrived", true],
      ["Anusha", 11, 0, 60, "9000000003", "Hydrafacial", "booked", false], ["Kiran", 12, 0, 30, "9000000001", "Acne follow-up", "done", true],
      ["Padma", 15, 30, 45, "9000000002", "Laser — face", "booked", false], ["Suresh", 17, 0, 30, "", "Hair fall", "booked", false],
      ["Meena", 18, 0, 60, "9000000003", "Chemical peel", "booked", true],
    ].map((r, i) => ({ id: "s" + i, name: r[0], ph: "98765432" + String(10 + i), atH: r[1], atM: r[2], mins: r[3], staff: r[4], staffName: (team.find((t) => t.phone === r[4]) || {}).name || "", concern: r[5], status: r[6], cf: r[7], room: r[5] === "Hydrafacial" ? "Hydrafacial" : r[5].startsWith("Laser") ? "Laser room" : "" }));
    // Passed and unmarked — the Leads screen's ✅/❌ strip (19 Nov).
    if (a === "due-marks") {
      if (!global.mockDue) global.mockDue = [["Bhavani", 3, "Skin glow"], ["…0970 (WhatsApp peru)", 20, "Consultation"]].map((r, i) => ({ id: "d" + i, name: r[0], ph: "98765400" + (10 + i), at: Date.now() - r[1] * 3600000, concern: r[2] }))
        .map((r) => Object.assign(r, { day: istDayS(r.at), time: tm(r.at), status: "booked" }));
      return send(200, { ok: true, list: global.mockDue });
    }
    if (a === "week") {
      // The real week carries "soon" (this week's rows) and "pending" (booked,
      // not yet confirmed, oldest booking first) — the Confirm-pending strip at
      // the top of the Appts tab is built from them (9 Nov).
      // In the evening every one of today's rows is in the past, which would
      // leave the strip empty whenever somebody looks after closing; a row
      // whose time has gone is shown as tomorrow's so the strip has something.
      const WHY2 = ["☎️ Inka call cheyyaledu — book ayi 3 gantalu", "📵 Call chesaru — ettaledu", "📩 Confirm message vellindi, patient reply raaledu"];
      const soon = global.mockSch.map((r, i) => { const a0 = r.at || at(r.atH, r.atM); const a1 = a0 > Date.now() ? a0 : a0 + 86400000; return Object.assign({}, r, { at: a1, day: istDayS(a1), time: tm(a1), ts: Date.now() - (3 + r.atH) * 600000, by: r.atH % 2 ? "AI agent" : "Sowmya", cfWhy: r.status === "booked" && !r.cf ? WHY2[i % WHY2.length] : "" }); });
      const pending = soon.filter((r) => r.status === "booked" && !r.cf && r.at > Date.now()).sort((x, y) => x.ts - y.ts);
      return send(200, { ok: true, team, soon, pending, days: Array.from({ length: 7 }, (_, i) => ({ day: istDayS(Date.now() + i * 86400000), total: i ? 3 : global.mockSch.length, mine: 0, unconfirmed: i ? 1 : pending.length })) });
    }
    // The reason a row is still unconfirmed, as the real server writes it.
    const WHY = ["☎️ Inka call cheyyaledu — book ayi 3 gantalu", "📵 Call chesaru — ettaledu", "📩 Confirm message vellindi, patient reply raaledu", "🆕 Ippude book ayindi — call cheyandi"];
    const whyOf = (r, i) => (r.status === "booked" && !r.cf ? WHY[i % WHY.length] : "");
    if (a === "day") {
      // The confirm-call chip, worded as api/schedule.js words it (11 Nov,
      // point 3): booked 50 min, 5 h and 44 h 41 min ago, so every form shows.
      const sinceWords = (min) => { const n = (v, o, m) => v + " " + (v === 1 ? o : m); if (min < 60) return n(min, "nimisham", "nimishalu");
        const hh = Math.floor(min / 60), mm = min % 60; if (hh < 24) return n(hh, "ganta", "gantalu") + (mm ? " " + n(mm, "nimisham", "nimishalu") : "");
        const dd = Math.floor(hh / 24), h2 = hh % 24; return n(dd, "roju", "rojulu") + (h2 ? " " + n(h2, "ganta", "gantalu") : ""); };
      const AGE = [50, 300, 2681, 90];
      const rows = global.mockSch.filter((r) => !r.filed).map((r, i) => { const since = AGE[i % AGE.length];
        return Object.assign({}, r, { at: r.at || at(r.atH, r.atM), day, time: tm(r.at || at(r.atH, r.atM)), cfWhy: whyOf(r, i), ts: Date.now() - since * 60000,
          risk: r.status === "booked" && !r.cf ? ["confirm call pending — " + sinceWords(since)] : [] }); });
      // Who came today (11 Nov, point 4): arrived/done rows still on the sheet,
      // plus the ones "Vacharu" filed away — the real server reads appt:done.
      const came = global.mockSch.filter((r) => r.status === "arrived" || r.status === "done").map((r) => Object.assign({}, r, { at: r.at || at(r.atH, r.atM), day, time: tm(r.at || at(r.atH, r.atM)), filed: !!r.filed }))
        .concat([{ id: "f1", name: "Swathi", ph: "9876543299", at: at(9, 30), day, time: tm(at(9, 30)), mins: 30, staff: "9000000001", staffName: "Dr. Nikhitha", concern: "Consultation", status: "done", cf: true, filed: true }])
        .sort((x, y) => x.at - y.at);
      // The day as a plan — free times and who could fill them — so the
      // booking sheet can be opened from a free slot and from the fill list.
      const freeAt = [11, 14, 16, 19].map((hh) => { const a1 = at(hh, 30) > Date.now() ? at(hh, 30) : at(hh, 30) + 86400000; return { at: a1, time: tm(a1) }; });
      const plan = { slots: 24, per: 2, closed: false, over: false, used: 5, free: freeAt,
        fill: [{ phone: "9876500771", name: "Prakash Naidu", kind: "lead", why: "A grade · Acne & scars", sub: "Eluru", urgent: true, said: "Contacted · 📵 Ettaledu" },
               { phone: "9876500772", name: "Kanaka Durga", kind: "cycle", why: "Hydrafacial malli cheyinchukovali", sub: "4 rojulu late" }] };
      return send(200, { ok: true, day, rows, came, team, plan, rooms: ["Consultation", "Laser room", "Hydrafacial", "Procedure room"],
        wait: [{ id: "w1", ph: "9876500777", name: "Bhavani", concern: "PICO laser", day, when: "evening", ts: Date.now() - 7200000, by: "Sowmya" }],
        counts: { total: rows.length, booked: rows.filter((r) => r.status === "booked").length, arrived: rows.filter((r) => r.status === "arrived").length,
          done: rows.filter((r) => r.status === "done").length, unconfirmed: rows.filter((r) => r.status === "booked" && !r.cf).length, came: came.length } });
    }
    let raw = ""; req.on("data", (c) => { raw += c; });
    return req.on("end", () => {
      let body = {}; try { body = JSON.parse(raw || "{}"); } catch (e) {}
      const r = global.mockSch.find((x) => x.id === body.id);
      if (a === "move" && r) { r.at = body.at; }
      if (a === "confirm" && r) { r.cf = true; r.cfAt = Date.now(); r.cfBy = "Owner"; r.cfVia = "desk"; }
      if (a === "cnote" && r) { r.cnotes = (r.cnotes || []).concat([{ ts: Date.now(), by: "Owner (mock)", text: body.text }]).slice(-5); r.cfWhy = "📝 " + body.text + " — Owner"; }
      // As the real server does: done / noshow leaves the sheet for appt:done.
      if (a === "status" && r) { r.status = body.status; if (body.status === "done" || body.status === "noshow") r.filed = true; }
      if (a === "assign" && r) { r.staff = body.staff; r.staffName = body.staffName; }
      return send(200, { ok: true });
    });
  }
  if (u.pathname === "/api/me") {  // portal-mock: the patient's own page
    const a = u.searchParams.get("a") || "home";
    if (a === "home") return send(200, { ok: true, phone: "9876543210", name: "Sita", due: 3000,
      upcoming: [{ at: Date.now() + 2 * 86400000, concern: "PICO laser — sitting 3", confirmed: false, doctor: "Dr. Nikhitha" }],
      visits: [{ at: Date.now() - 20 * 86400000, concern: "PICO laser — sitting 2" }, { at: Date.now() - 50 * 86400000, concern: "Consultation" }],
      bills: [{ id: "B1001", date: Date.now() - 20 * 86400000, items: ["PICO laser × 6"], total: 30000, paid: 27000, balance: 3000, pay: "/pay.html?b=B1001&t=x", receipt: "/pay.html?b=B1001&t=x" }],
      packages: [{ treatment: "PICO laser", done: 2, total: 6, left: 4, nextDue: Date.now() + 2 * 86400000, status: "active" }] });
    return send(200, { ok: true, msg: "Ee number clinic records lo unte, WhatsApp lo code vastundi.", token: "mock" });
  }
  if (u.pathname === "/api/pay") {  // pay-mock: the patient's bill link
    if (req.method === "POST") return send(200, { ok: true, msg: "Thank you 🙏 Clinic bank lo check chesi confirm chestundi." });
    const url = "upi://pay?pa=dermaluxe%40okaxis&pn=DermaLuxe%20by%20Medicare&am=3000&cu=INR&tn=DermaLuxe%20bill%20B1001";
    return require("qrcode").toString(url, { type: "svg", margin: 1 }).then((qr) => send(200, { ok: true,
      bill: { id: "B1001", name: "Sita", date: Date.now() - 86400000 * 3, items: [{ name: "Laser — face", qty: 1, price: 5000 }], payments: [{ amount: 2000, mode: "cash", ts: Date.now() - 86400000 * 3 }], total: 5000, paid: 2000, balance: 3000 },
      upi: { vpa: "dermaluxe@okaxis", payee: "DermaLuxe by Medicare", url, qr }, razorpay: null }));
  }
  if (u.pathname === "/api/inbox") {  // inbox-mock: WhatsApp conversations
    const a = u.searchParams.get("a") || "list";
    if (a === "list") return send(200, { ok: true, canReply: true, unread: mockIb.reduce((n, t) => n + t.unread, 0),
      review: { day: "2026-09-19", checked: 12, score: 78, summary: "Chala chats lo slots baaga offer chesindi · Okka chat lo price cheppesindi · Price rule lint lo undi, ippudu rewrite avutundi", lint: { checked: 4, rewritten: 3 },
        findings: [{ phone: "3210", who: "Lakshmi Priya", severity: "high", issue: "PICO laser ki ₹8,000 ani price cheppindi", fix: "Consultation lo doctor exact plan istaru ani cheppi slot adagali" }, { phone: "0223", who: "Ravi Teja", severity: "medium", issue: "Rendu questions okate message lo", fix: "Okka question, migilinavi statements" }] },
      needs: ibRows().filter((t) => t.need).length, counts: ibRows().reduce((c, t) => { c[t.bucket] = (c[t.bucket] || 0) + 1; return c; }, { need: 0, ai: 0, booked: 0, quiet: 0 }),
      today: { people: 23, newChats: 9, msgsIn: 141, ai: 128, staff: 6, booked: 3 },
      threads: ibRows().map((t, i) => Object.assign(t, i % 3 === 0 ? { toRead: true } : { readBy: { by: "hemasri", ts: Date.now() - 40 * 60000 } }, i % 2 === 0 ? { sum: "Hair fall 1 yr · Pedavegi · Sat 7 PM slot hold, confirm call kavali" } : {})) });
    if (a === "summary") return send(200, { ok: true, sum: { upTo: Date.now(), ts: Date.now(), line: "Hair fall 1 yr · Pedavegi · Sat 7 PM slot hold", points: ["👤 Patient: 1 year nunchi hair fall, Pedavegi nunchi, PRP price adigaru", "🤖 Agent: 3 tips ichindi, PRP gurinchi simple ga cheppindi, Sat 7 PM slot hold chesindi", "📍 Ippudu: slot hold, confirm call inka avvaledu", "👉 Desk: ivala call chesi Sat 7 PM confirm cheyyandi, consultation ₹300 cheppandi"], flags: ["patient asked price"] } });
    if (a === "photo") {
      const png = require("fs").readFileSync(require("path").join(__dirname, "..", "assets", "app", "icon-192.png"));
      res.writeHead(200, { "Content-Type": "image/png" }); return res.end(png);
    }
    if (a === "thread") {
      const t0 = mockIb.find((x) => x.phone === u.searchParams.get("phone"));
      if (t0 && !t0.msgs.some((m) => m.photo)) t0.msgs.push({ dir: "in", text: "[📷 photo]", photo: 1, ts: Date.now() - 60000 });
      const t = mockIb.find((x) => x.phone === u.searchParams.get("phone"));
      if (!t) return send(404, { error: "Ee number tho chat ledu" });
      t.unread = 0;
      const row = ibRows().find((x) => x.phone === t.phone) || {};
      return send(200, { ok: true, phone: t.phone, msgs: t.msgs, meta: { name: t.name, lastIn: t.msgs.filter((m) => m.dir === "in").pop().ts }, human: t.human, open: t.open, canReply: true, waFail: mockFail[t.phone] || null,
        readBy: { by: "hemasri", ts: Date.now() - 3600000 }, sum: u.searchParams.get("phone").endsWith("0") ? null : { upTo: 0, line: "old", points: ["👤 Patient: paata summary"], flags: [] },
        card: { grade: row.grade, score: row.score, problem: row.concern, village: row.village, km: row.km, since: "6 nelalu", next: { kind: "book", text: "Slot pettandi — Saturday evening" }, goal: row.goal, stage: row.stage, need: row.need, concern: row.concern, visits: 0 } });
    }
    let raw = ""; req.on("data", (c) => { raw += c; });
    return req.on("end", () => {
      let body = {}; try { body = JSON.parse(raw || "{}"); } catch (e) {}
      const t = mockIb.find((x) => x.phone === body.phone);
      if (!t) return send(404, { error: "Ee number tho chat ledu" });
      if (a === "takeover") { t.human = body.on === false ? null : { by: "Owner (mock)", ts: Date.now() }; return send(200, { ok: true, human: t.human }); }
      if (a === "reply") {
        t.msgs.push({ dir: "out", by: "Owner (mock)", text: body.text, ts: Date.now(), via: t.open ? "text" : "template" });
        t.human = { by: "Owner (mock)", ts: Date.now() };
        return send(200, { ok: true, via: t.open ? "text" : "template", human: t.human });
      }
      return send(400, { error: "Unknown action" });
    });
  }
  if (u.pathname === "/api/stock") {  // stock-mock
    const a = u.searchParams.get("a") || "list";
    if (a === "list") return send(200, { ok: true, canEdit: true, lowCount: 2,
      units: ["pcs","box","ml","vial","pack","kit","tube","pair"],
      rows: [
        { id: "s1", name: "PRP kits", qty: 2, unit: "kit", low: 3, isLow: true, by: "Latha", updatedAt: Date.now() - 3600000 },
        { id: "s2", name: "Diode laser tips", qty: 1, unit: "pcs", low: 2, isLow: true, note: "1064nm", by: "Owner", updatedAt: Date.now() - 86400000 },
        { id: "s3", name: "Nitrile gloves", qty: 8, unit: "box", low: 3, isLow: false, by: "Sowmya", updatedAt: Date.now() - 7200000 },
      ],
      log: [{ ts: Date.now() - 3600000, name: "PRP kits", change: -1, left: 2, reason: "vaadaam", by: "Latha" }] });
    return send(200, { ok: true, item: { id: "s1", name: "PRP kits", qty: 3, unit: "kit", isLow: true }, warned: true });
  }
  if (u.pathname === "/api/attend") {  // attend-mock
    const a = u.searchParams.get("a") || "day";
    if (a === "day") return send(200, { ok: true, day: "2026-09-15", today: "2026-09-15", canManage: true,
      statuses: ["present","leave","half","holiday"], labels: { present:"Vachcharu", leave:"Leave", half:"Half day", holiday:"Selavu" },
      me: { phone: "9010427777", status: null, in: 0, out: 0 },
      counts: { present: 2, leave: 1, unmarked: 1 },
      rows: [
        { phone: "9876500051", name: "Sowmya", role: "reception", status: "present", in: Date.now()-14400000, out: 0, inAt: "9:15 am", outAt: "", note: "", markedBy: "Sowmya" },
        { phone: "9876500052", name: "Latha", role: "therapist", status: "leave", in: 0, out: 0, inAt: "", outAt: "", note: "fever", markedBy: "Owner" },
        { phone: "9876500053", name: "Kiran", role: "doctor", status: "present", in: Date.now()-10800000, out: 0, inAt: "10:00 am", outAt: "", note: "", markedBy: "Kiran" },
        { phone: "9010427777", name: "Owner", role: "owner", status: null, in: 0, out: 0, inAt: "", outAt: "", note: "", markedBy: "" },
      ] });
    if (a === "month") return send(200, { ok: true, month: "2026-09",
      rows: [{ name: "Sowmya", present: 12, half: 1, leave: 2 }, { name: "Latha", present: 11, half: 0, leave: 3 }] });
    return send(200, { ok: true, at: "9:15 am" });
  }
  if (u.pathname === "/api/expense" && u.searchParams.get("a") === "pnl") {  // pnl-mock
    const month = u.searchParams.get("month") || new Date(Date.now() + 19800000).toISOString().slice(0, 7);
    const days = Array.from({ length: 19 }, (_, i) => ({ day: month + "-" + String(i + 1).padStart(2, "0"), in: [0, 6].includes(i % 7) ? 0 : 8000 + ((i * 3719) % 14000), out: i % 4 === 0 ? 3000 + (i * 911) % 5000 : (i % 3 ? 400 : 0) }));
    const collected = days.reduce((n, d) => n + d.in, 0), spent = days.reduce((n, d) => n + d.out, 0);
    return send(200, { ok: true, month, prev: "2026-08",
      cur: { month, collected, billed: collected + 42000, spent, profit: collected - spent, margin: Math.round((collected - spent) / collected * 100), patients: 64, days,
        byMode: { cash: 61000, upi: 118000, card: 9000 },
        byCategory: [{ name: "Salaries", amount: 22000 }, { name: "Consumables", amount: 9800 }, { name: "Marketing & ads", amount: 6100 }, { name: "Electricity & water", amount: 2300 }],
        treatments: [{ name: "PICO laser", count: 9, value: 54000 }, { name: "Hydrafacial", count: 14, value: 42000 }, { name: "PRP", count: 8, value: 36000 }, { name: "Chemical peel", count: 11, value: 22000 }, { name: "Consultation", count: 40, value: 20000 }] },
      before: { month: "2026-08", collected: 162000, spent: 51000, profit: 111000, margin: 69, patients: 58 },
      change: { collected: Math.round((collected - 162000) / 1620), spent: Math.round((spent - 51000) / 510), profit: Math.round((collected - spent - 111000) / 1110) } });
  }
  if (u.pathname === "/api/expense") {  // expense-mock
    const a = u.searchParams.get("a") || "summary";
    const rows = [
      { id: "E10011", amount: 1200, category: "Consumables", note: "PRP kits", mode: "cash", by: "Reception", ts: Date.now() - 3600000 },
      { id: "E10012", amount: 800, category: "Electricity & water", mode: "upi", by: "Owner", ts: Date.now() - 7200000 },
    ];
    if (a === "summary") return send(200, { ok: true, today: "2026-09-15", month: "2026-09",
      day: { collected: 12500, spent: 2000, left: 10500, rows },
      monthly: { collected: 186000, spent: 74300, left: 111700, count: 31,
        byCategory: [{ name: "Salaries", amount: 45000 }, { name: "Consumables", amount: 14300 }, { name: "Rent", amount: 15000 }] },
      cats: ["Consumables", "Medicines & products", "Salaries", "Rent", "Electricity & water", "Marketing & ads", "Other"],
      canEdit: true });
    return send(200, { ok: true });
  }
  if (u.pathname === "/api/money") {
    const a = u.searchParams.get("a") || "day";
    if (a === "day") return send(200, { ok: true, day: "2026-09-15", collected: 12500, billed: 15000,
      byMode: { cash: 5000, upi: 7500, card: 0, other: 0 }, count: 3,
      payments: [{ billId: "B1007", phone: "9876500041", name: "Latha Devi", amount: 5000, mode: "cash", by: "Reception", ts: Date.now() - 5400000 }] });
    if (a === "of") return send(200, { ok: true, due: 3000, bills: [{ id: "B1001", phone: "9876543210", name: "Sita Rani",
      ts: Date.now() - 7 * 86400000, total: 5000, paid: 2000, balance: 3000, items: [{ name: "Laser — face", amount: 5000 }],
      payments: [{ amount: 2000, mode: "upi", by: "Reception", ts: Date.now() - 7 * 86400000 }] }] });
    if (a === "rates") return send(200, { ok: true, canEdit: true, rates: [
      { id: "laser-face", name: "Laser — full face", price: 5000 },
      { id: "prp", name: "PRP hair therapy", price: 4000 },
      { id: "peel", name: "Chemical peel", price: 2500 },
      { id: "hydra", name: "Hydrafacial", price: 3500 }] });
    if (a === "dues") return send(200, { ok: true, due: 8500,
      rows: [{ id: "B1001", phone: "9876500041", name: "Latha Devi", ts: Date.now() - 7 * 86400000, total: 5000, paid: 2000, balance: 3000, reminded: 0 },
             { id: "B1004", phone: "9876500045", name: "Ravi Kumar", ts: Date.now() - 12 * 86400000, total: 8000, paid: 2500, balance: 5500, reminded: Date.now() - 2 * 86400000 }] });
    return send(200, { ok: true });
  }
  if (u.pathname === "/api/academy") {  // acad:st-mock
    const a = u.searchParams.get("a") || "list";
    // The real server computes `progress` from what it already stores; the
    // mock mirrors the same shape so the dashboard is exercised honestly.
    const iso = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const st = [
      { id: "DLA001", name: "Keerthi", phone: "9876500021", course: "skin", duration: "1 month", fee: 49999, paid: 49999, payments: [{ amount: 9999, mode: "UPI", ts: Date.now() - 20 * 86400000, by: "Sowmya" }, { amount: 40000, mode: "UPI", ts: Date.now() - 12 * 86400000, by: "hemasri" }, { amount: 47500, mode: "UPI", ts: Date.now() - 11 * 86400000, by: "hemasri", voided: { by: "Owner", ts: Date.now() - 86400000, why: "tappuga malli enter chesaru" } }], status: "enrolled", onboarded: 1, startISO: iso(12), created: Date.now() - 20 * 86400000, notes: [] },
      { id: "DLA002", name: "Harika", phone: "9876500022", course: "both", duration: "2 months", fee: 99999, paid: 9999, status: mockStStatus.status || "enrolled", statusReason: mockStStatus.reason || "", statusBy: mockStStatus.by || "", onboarded: 0, startISO: iso(-9), created: Date.now() - 3 * 86400000, notes: [] },
      { id: "DLA004", name: "Rama Lakshmi", phone: "9876500036", course: "skin", duration: "1 month", fee: 49999, paid: 9999, status: "inactive", statusReason: "Classes ki raavadam ledu — interest ledu annaru", statusBy: "hemasri", statusAt: Date.now() - 86400000, batch: 1, onboarded: 1, startISO: "2026-10-20", created: Date.now() - 25 * 86400000, notes: [] },
      { id: "DLA003", name: "Sravani", phone: "9876500023", course: "hair", duration: "1 month", fee: 49999, paid: 49999, status: "completed", onboarded: 1, startISO: iso(40), certNo: "DLA-C-0007", created: Date.now() - 50 * 86400000, notes: [] },
    ].map((x) => Object.assign(x, mockStExtra[x.id] || {}, { attSum: Object.assign({ present: 0, absent: 0, unmarked: 0, today: "", day: new Date().toISOString().slice(0, 10) }, (mockStExtra[x.id] || {}).attSum || {}) })).map((x) => Object.assign(x, { progress: progressOf(x) }));
    if (a === "students" || a === "list") return send(200, { ok: true, students: st });
    // The seat board, in the shape api/academy.js returns it (the dashboard
    // reads deadline.offerDays; without it the tab shows an error the real
    // server never causes).
    if (a === "funnel") return send(200, { ok: true,
      seats: { total: 10, booked: 1, left: 9 }, money: { collected: 19998, pending: 130000 },
      batch: { no: 2, start: "10 November 2026", startISO: "2026-11-10", seats: 10 },
      counts: { reserved: 2, enquiry: 3, lost: 1 },
      deadline: { offerDays: 0, batchDays: 0, offer: "10 Nov 2026", batch: "10 November 2026" },
      rows: [
        { phone: "9876500031", name: "Divya", course: "skin", stage: "enquiry", quietDays: 3, paid: 0, balance: 49999, lastTouch: Date.now() - 3 * 86400000 },
        { phone: "9876500033", name: "Swathi", course: "hair", stage: "enquiry", quietDays: 0, paid: 0, balance: 49999, lastTouch: Date.now() - 3600000 },
        { phone: "9876500032", name: "Rekha", course: "both", stage: "reserved", batch: 2, quietDays: null, paid: 9999, balance: 90000, lastTouch: Date.now() - 86400000 },
        { phone: "9876500036", name: "Rama Lakshmi", id: "DLA-1001", course: "skin", duration: "1 month", stage: "reserved", batch: 1, startISO: "2026-10-20", quietDays: null, paid: 9999, balance: 40000, onboarded: true, lastTouch: Date.now() - 5 * 86400000 },
        { phone: "9876500035", name: "Lalitha", course: "skin", stage: "enquiry", quietDays: 4, paid: 0, balance: 49999, lastTouch: Date.now() - 4 * 86400000,
          outcome: "noanswer", lastNote: { ts: Date.now() - 4 * 86400000, by: "hemasri", text: "Call — ettaledu" } },
        { phone: "9876500034", name: "Anusha", course: "skin", stage: "lost", quietDays: 9, paid: 0, balance: 0, lastTouch: Date.now() - 9 * 86400000,
          outcome: "notinterested", closedBy: "Sowmya", closedAt: Date.now() - 9 * 86400000, lastNote: { ts: Date.now() - 9 * 86400000, by: "Sowmya", text: "Call — interest ledu" } },
      ] });
    if (a === "reopen") return send(200, { ok: true, url: "https://www.dermaluxe.ai/academy-join.html?t=xyz" });
    if (a === "status") {   // the status with its reason comes back on the student, as the real server returns it (12 Nov, point 2)
      let body = ""; req.on("data", (c) => (body += c));
      return req.on("end", () => {
        let b = {}; try { b = JSON.parse(body || "{}"); } catch (e) {}
        if (["inactive", "dropped"].includes(b.status) && !String(b.reason || "").trim()) return send(400, { error: "Reason raayandi — enduku " + b.status + " ani" });
        mockStStatus = { status: b.status, reason: String(b.reason || ""), by: "hemasri" };
        const s2 = Object.assign({}, st.filter((x) => x.id === b.id)[0] || st[1], { status: b.status, statusReason: mockStStatus.reason, statusBy: "hemasri", statusAt: Date.now() });
        return send(200, { ok: true, student: Object.assign(s2, { progress: progressOf(s2) }) });
      });
    }
    // Discount and days in class, as api/academy.js answers them (12 Nov, second copy).
    if (a === "pay" || a === "attend") {
      let body = ""; req.on("data", (c) => (body += c));
      return req.on("end", () => {
        let b = {}; try { b = JSON.parse(body || "{}"); } catch (e) {}
        const s0 = st.find((x) => x.id === b.id) || st[1], ex = mockStExtra[s0.id] = mockStExtra[s0.id] || {};
        if (a === "pay") {
          const amt = Number(b.amount) || 0, d = Number(b.discount) || 0;
          if (!amt && !d) return send(400, { error: "amount or discount required" });
          const list = ex.feeList || s0.fee, disc = (ex.discount || 0) + d, paid = (ex.paid != null ? ex.paid : s0.paid) + amt;
          if (list - disc < paid) return send(400, { error: "Discount ekkuva" });
          Object.assign(ex, { paid, fee: list - disc, feeList: list, discount: disc });
        } else {
          const a0 = Object.assign({ present: 0, absent: 0, unmarked: 3, today: "", day: new Date().toISOString().slice(0, 10) }, ex.attSum || {});
          if (a0.today === "p") a0.present--; if (a0.today === "a") a0.absent--;
          a0.today = b.mark || ""; if (a0.today === "p") a0.present++; if (a0.today === "a") a0.absent++;
          ex.attSum = a0;
        }
        const s2 = Object.assign({}, s0, ex);
        return send(200, { ok: true, student: Object.assign(s2, { progress: progressOf(s2) }), receipt: null });
      });
    }
    if (a === "pay") {
      // mirror the real server: the paid student comes back WITH progress
      const s2 = Object.assign({}, st[1], { paid: st[1].fee });
      return send(200, { ok: true, student: Object.assign(s2, { progress: progressOf(s2) }), receipt: null });
    }
    return send(200, { ok: true, students: st, student: Object.assign({}, st[0], { progress: progressOf(st[0]) }) });
  }
  if (u.pathname === "/api/patient") {  // pt-msg-mock
    const a = u.searchParams.get("a") || "list";
    const p = () => Object.assign({ phone: "9876543210", name: "Sita Rani", since: Date.now() - 86400000 * 40, allergies: "",
      counts: { visits: 2, booked: 1, photos: 3, upcoming: 1, came: 2, noShows: 1 },
      photos: [{ id: "a".repeat(32), ts: Date.now() - 86400000 * 38, by: "Latha", label: "Before" }, { id: "b".repeat(32), ts: Date.now() - 86400000 * 20, by: "Latha", label: "Sitting 3" }, { id: "c".repeat(32), ts: Date.now() - 86400000 * 2, by: "Latha", label: "After" }],
      visits: [{ key: "k1", ts: Date.now() - 86400000 * 40, concern: "Acne scars", src: "whatsapp", status: "visited" }, { key: "k2", ts: Date.now() - 86400000 * 5, concern: "Pigmentation", src: "instagram", status: "booked", slot: "Sat 5 PM" }],
      notes: [{ ts: Date.now() - 86400000 * 39, by: "Sowmya", text: "Called — coming Monday 11 AM" }],
      appts: [{ at: Date.now() + 86400000 * 2, concern: "PICO sitting 4", cf: true }],
      past: [{ at: Date.now() - 86400000 * 38, concern: "Consultation" }, { at: Date.now() - 86400000 * 20, concern: "MNRF sitting 3" }, { at: Date.now() - 86400000 * 10, concern: "MNRF sitting 4", noShow: true }],
      ratings: [{ ts: Date.now() - 86400000 * 18, rating: 5, concern: "MNRF" }],
      spent: { bills: 2, billed: 32000, paid: 24000, due: 8000 },
      chat: { count: 14, human: null, last: [{ dir: "in", text: "Repu appointment ki vastanu", ts: Date.now() - 3600000 }, { dir: "out", by: "ai", text: "Super 🙏 Repu 11 AM, see you!", ts: Date.now() - 3500000 }] },
    }, mockStage);
    if (a === "list") {
      // Eight people over several days, so the date chips and the day
      // headings can be seen (11 Nov, point 6); q / from / to as the server.
      const istDayP = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
      const H = 3600000, D = 86400000;
      const ppl = [["Sita Rani", "9876543210", "acne", 3, 13 * 60000], ["Lucky", "6301670316", "Facial hair removal — laser", 1, 3 * H], ["Durga Kola", "7095087771", "Skin consultation (reschedule)", 3, D],
        ["Kiran", "7306667703", "Hair fall — PRP/GFC", 2, D + 2 * H], ["Phanindra", "8106186218", "Appointment cancelled", 2, 3 * D], ["Abbadasani Spandana", "7981387392", "Nursing staff — fresher", 1, 6 * D],
        ["Allhamdulillah", "7997269386", "Face laser hair removal", 2, 12 * D], ["Sowmya K", "9440012345", "Pigmentation", 1, 40 * D]];
      let rows = ppl.map((x, i) => Object.assign(p(), { name: x[0], phone: x[1], concern: x[2], visits: x[3], repeat: x[3] > 1, everBooked: i % 2 === 0, last: Date.now() - x[4], first: Date.now() - x[4] - 30 * D,
        stage: i ? "" : mockStage.stage || "", stageAt: 0,
        stageLabel: !i && mockStage.stage ? ({consult:"Consultation",plan:"Plan ichcharu",procedure:"Procedure nadustundi",course:"Course ayipoyindi",review:"Review / maintenance",declined:"Vaddannaru"})[mockStage.stage] : "" }));
      const term = (u.searchParams.get("q") || "").toLowerCase(), from = u.searchParams.get("from") || "", to = u.searchParams.get("to") || from;
      if (term) rows = rows.filter((r) => (r.name + r.phone + r.concern).toLowerCase().includes(term));
      const all = rows.length;   // after the search, before the days — as api/patient.js counts it
      const visited = rows.filter((r) => r.everBooked).length;
      if (u.searchParams.get("visited") === "1") rows = rows.filter((r) => r.everBooked);   // the people who came (11 Nov, point 1)
      if (/^\d{4}-\d{2}-\d{2}$/.test(from)) rows = rows.filter((r) => { const d = istDayP(r.last); return d >= from && d <= to; });
      return send(200, { ok: true, rows, total: rows.length, all, visited, repeats: rows.filter((r) => r.repeat).length,
        stages: [["consult","Consultation"],["plan","Plan ichcharu"],["procedure","Procedure nadustundi"],["course","Course ayipoyindi"],["review","Review / maintenance"],["declined","Vaddannaru"]]
          .map(([key,label]) => ({ key, label, count: rows.filter((r) => r.stage === key).length })),
        stageless: rows.filter((r) => !r.stage).length });
    }
    if (a === "stage") {
      let body = ""; req.on("data", (c) => (body += c));
      return req.on("end", () => {
        const b2 = (() => { try { return JSON.parse(body || "{}"); } catch (e) { return {}; } })();
        const from = mockStage.stage || "";
        mockStage.stage = b2.stage || "";
        mockStage.stageAt = mockStage.stage ? Date.now() : 0;
        mockStage.stageBy = mockStage.stage ? "Owner (mock)" : "";
        mockStage.stageNote = b2.note || "";
        if (from !== mockStage.stage) mockStage.stageLog.unshift({ ts: Date.now(), by: "Owner (mock)", from, to: mockStage.stage, note: b2.note || "" });
        return send(200, { ok: true, patient: p() });
      });
    }
    return send(200, { ok: true, patient: p(), via: "message" });
  }
  if (u.pathname === "/api/photo" && u.searchParams.get("a") === "get") {  // photo-mock: a coloured square per id
    const id = u.searchParams.get("id") || "";
    const col = id[0] === "a" ? "#b45309" : id[0] === "b" ? "#d97706" : "#fbbf24";
    res.writeHead(200, { "Content-Type": "image/svg+xml" });
    return res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="${col}"/><text x="150" y="210" font-size="40" text-anchor="middle" fill="#fff" font-family="sans-serif">${id[0] === "a" ? "BEFORE" : id[0] === "b" ? "MID" : "AFTER"}</text></svg>`);
  }
  if (u.pathname === "/api/files") {  // files-mock: the real files/manifest.json, as api/files.js returns it (11 Nov, point 8)
    const a = u.searchParams.get("a") || "list";
    if (a === "list") { const mf = JSON.parse(fs.readFileSync(path.join(ROOT, "files/manifest.json"), "utf8"));
      return send(200, { ok: true, generated: mf.generated, groups: mf.groups, material: { tracks: [{ key: "skin", title: "Skin track" }, { key: "hair", title: "Hair track" }], days: 30, books: [{ key: "full", title: "30-day study material — skin & hair" }] }, posters: false }); }
    if (a === "mlink") return send(200, { ok: true, url: "/files/forms/ht-consent-form.pdf", expiresIn: 900 });
  }
  if (u.pathname === "/api/incentive") {  // incentive-mock: same shape as api/incentive.js report (11 Nov, point 9)
    const month = new Date(Date.now() + 19800000).toISOString().slice(0, 7);
    const rate = (c, t, pc, v) => ({ collectPct: c, treatPct: t, perConv: pc, visitTarget: v });
    const rows = [
      { phone: "9876500051", name: "Sowmya", role: "reception", collected: 84000, treated: 0, conversions: 8, visits: 6, rate: rate(1, 0, 50, 20), amount: 1240 },
      { phone: "9876500053", name: "Kiran", role: "doctor", collected: 0, treated: 62000, conversions: 0, visits: 0, rate: rate(0, 5, 0, 0), amount: 3100 },
      { phone: "9876500052", name: "Latha", role: "therapist", collected: 0, treated: 18000, conversions: 2, visits: 1, rate: rate(0, 3, 50, 10), amount: 640 }];
    if (req.method === "POST") return send(200, { ok: true, rules: { roles: {}, people: {} } });
    // ?incstaff=1 on the page URL shows a colleague's own tile (the mock user is the owner, and the real API hides the tile from the owner).
    if (/incstaff=1/.test(req.headers.referer || "")) return send(200, { ok: true, month, owner: false, rows: [rows[0]] });
    return send(200, { ok: true, month, owner: true, rows, rules: { roles: { reception: rate(1, 0, 50, 20), doctor: rate(0, 5, 0, 0), therapist: rate(0, 3, 50, 10) }, people: {} }, total: rows.reduce((n, x) => n + x.amount, 0) });
  }
  if (u.pathname.startsWith("/api/")) return send(200, { ok: true, rows: [], photos: [], days: [], team: [] });

  let f = u.pathname === "/" ? "/staff.html" : u.pathname;
  const file = path.join(ROOT, f.replace(/^\/+/, ""));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("not found"); }
  // ?fastlock=1 shortens the idle lock so it can be watched instead of waited
  // out. Development only; the real file is never changed.
  if (u.searchParams.get("fastlock") === "1" && file.endsWith(".html")) {
    const html = fs.readFileSync(file, "utf8").replace("var WEB_LOCK_AFTER = 10 * 60 * 1000;", "var WEB_LOCK_AFTER = 3000;");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(html);
  }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log("mock staff dashboard on http://localhost:" + PORT + " (" + TOTAL + " leads)"));
