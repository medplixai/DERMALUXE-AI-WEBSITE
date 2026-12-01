// api/academy.js — DermaLuxe Academy student lifecycle.
//   student record  → KV acad:st:<id>   (index list acad:st:list)
//   documents       → rendered by _docs.js, stored in KV acad:doc:<docId>, served by /api/doc
//   delivery        → WhatsApp (notify.sendWaDocLink / sendWaImageLink / sendWa)
//
// Public   : ?a=form&t=<token>          — onboarding form data  (academy-join.html)
//            POST a=submit {t, ...}     — student fills the form → docs generated & sent
// Staff    : Bearer token from /api/staff → list, create, pay, send, certify, status
const crypto = require("crypto");
const guard = require("./_guard.js");
const notify = require("./_notify.js");
const docs = require("./_docs.js");

const BASE = "https://www.dermaluxe.ai";
const LIST = "acad:st:list";
// The statuses a student can be in, in the order the desk's filter shows
// them. "enquiry" is somebody who only asked (no seat); the rest hold or
// held a seat. Inactive and discontinued are set with a reason.
const STATUSES = ["enquiry", "enrolled", "active", "training", "inactive", "dropped", "completed"];
const STATUS_LABEL = { enquiry: "Enquiry", enrolled: "Seat booked", active: "Active", training: "Training nadustondi", inactive: "Inactive", dropped: "Discontinued", completed: "Completed" };
const NEEDS_REASON = ["inactive", "dropped"];
const DOC_TTL = 60 * 60 * 24 * 180;     // 180 days
const json = (res, c, o) => { res.setHeader("Cache-Control", "no-store"); return res.status(c).json(o); };
const digits10 = (s) => String(s || "").replace(/\D/g, "").slice(-10);
const secret = () => process.env.STAFF_SECRET || process.env.ADMIN_KEY || process.env.WA_WEBHOOK_TOKEN || "";
const sign = (p) => crypto.createHmac("sha256", secret()).update(p).digest("hex");
const linkToken = (id) => `${id}.${sign("acad:" + id).slice(0, 24)}`;
const checkToken = (t) => {
  const [id, sig] = String(t || "").split(".");
  return id && sig && guard.safeEqual(sig, sign("acad:" + id).slice(0, 24)) ? id : null;
};
function staffUser(req) {
  const h = String(req.headers.authorization || "");
  const tok = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  const [payload, sig] = tok.split(".");
  if (!payload || !sig || !secret() || !guard.safeEqual(sig, sign(payload))) return null;
  try { const u = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); return u.exp > Date.now() ? { phone: u.p, name: u.n, role: u.r } : null; } catch (e) { return null; }
}

// A free-form WhatsApp message only delivers inside the 24-hour customer window.
// Try it; if the window is shut, open it with an approved template so the student
// replies and the pending item is delivered by api/whatsapp.js.
async function waSend(cfg, s, text, templateLine, tpl) {
  const first = String(s.name || "Student").trim().split(" ")[0] || "Student";
  if (await notify.sendWa(s.phone, text)) return true;
  if (tpl) { const r = await notify.sendAcademyTemplate(s.phone, tpl.name, tpl.params, tpl.urlSuffix, templateLine); return !!(r && r.ok); }
  const t = await notify.sendWaTemplate(s.phone, "clinic_update", [first, String(templateLine || "DermaLuxe Academy nunchi meeku oka update undi — 'hi' ani reply cheyandi.").slice(0, 250)]);
  return !!(t && t.ok);
}
// A document we just generated: normal send, else the academy_document template
// (its URL button opens /api/doc, so it works outside the 24-hour window).
async function sendDoc(s, d, caption, label) {
  if (!d) return false;
  const first = String(s.name || "Student").trim().split(" ")[0] || "Student";
  const ok = /\.jpg$/i.test(d.name) ? await notify.sendWaImageLink(s.phone, d.url, caption) : await notify.sendWaDocLink(s.phone, d.url, d.name, caption);
  if (ok) return true;
  const r = await notify.sendAcademyTemplate(s.phone, "academy_document", [first, label || "document", s.id], d.id,
    `Mee ${label || "document"} ready — 'hi' ani reply cheyandi, pampistam.`);
  return !!(r && r.ok);
}
const getSt = async (cfg, id) => { const r = await guard.kvCommand(cfg, ["GET", `acad:st:${id}`]).catch(() => ({})); try { return r.result ? JSON.parse(r.result) : null; } catch (e) { return null; } };
async function putSt(cfg, s) {
  const r = await guard.kvCommand(cfg, ["SET", `acad:st:${s.id}`, JSON.stringify(s)]);
  if (!r || r.error) throw new Error("Could not save the student record (storage)");
  if (s.phone) await guard.kvCommand(cfg, ["SET", `acad:ph:${digits10(s.phone)}`, s.id, "EX", "31536000"]).catch(() => {});
  return r;
}

async function saveDoc(cfg, b64, kind, name) {
  const id = crypto.randomBytes(16).toString("hex");
  const r = await guard.kvCommand(cfg, ["SET", `acad:doc:${id}`, JSON.stringify({ t: kind, b: b64, n: name }), "EX", String(DOC_TTL)]);
  if (!r || r.error) throw new Error("Document storage failed for " + name);
  return { id, url: `${BASE}/api/doc?id=${id}`, name };
}
// Build + store the documents a student needs. which: receipt|admission|idcard|certificate
async function buildDocs(cfg, s, which, extra = {}) {
  const jobs = [];
  if (which.includes("receipt")) {
    const amt = extra.payment ? Number(extra.payment.amount) : Number(s.paid || 0);
    if (amt > 0) {
      const seq = (s.payments || []).length || 1;
      const p = extra.payment || { no: `R-${s.id}-${seq}`, amount: amt, mode: s.payMode || "UPI", ref: s.payRef || "", label: extra.label || "Seat reservation advance", ts: s.paidOn || Date.now() };
      if (!p.no) p.no = `R-${s.id}-${seq}`;
      jobs.push({ key: "receipt", html: docs.receiptHtml(s, p), kind: "a4", name: `DermaLuxe-Receipt-${s.id}-${seq}.pdf`, type: "pdf" });
    }
  }
  if (which.includes("admission")) jobs.push({ key: "admission", html: docs.admissionHtml(s), kind: "a4", name: `DermaLuxe-Admission-${s.id}.pdf`, type: "pdf" });
  if (which.includes("idcard")) jobs.push({ key: "idcard", html: docs.idCardHtml(s), kind: "jpg", w: 454, h: 371, name: `DermaLuxe-IDCard-${s.id}.jpg`, type: "jpg" });
  if (which.includes("certificate")) jobs.push({ key: "certificate", html: docs.certificateHtml(s), kind: "a4l", name: `DermaLuxe-Certificate-${s.id}.pdf`, type: "pdf" });
  if (!jobs.length) return {};
  const rendered = await docs.renderBatch(jobs);      // one browser for all of them
  const out = {};
  for (const j of jobs) if (rendered[j.key]) out[j.key] = await saveDoc(cfg, rendered[j.key], j.type, j.name);
  s.files = Object.assign({}, s.files, out);
  await putSt(cfg, s);
  return out;
}
const adminPhones = () => guard.ownerPhones();
async function alertAdmins(text) { await Promise.allSettled(adminPhones().map((ph) => notify.sendWa(ph, text))); }

// How far through the course a student actually is, and what is still owed to
// them. Every piece of this was already stored — it had just never been put
// together into one answer, so "eee student ekkada undi?" needed three
// screens and some arithmetic.
function progressOf(s) {
  const DAY = 86400000;
  const months = (() => {
    const m = String(s.duration || "1 month").match(/(\d+)/);
    return Math.max(1, Math.min(12, m ? Number(m[1]) : 1));
  })();
  // Days of training by course, for the students list only (owner, 19 Nov:
  // "students list lo rojula lekka matrame marchu", from the desk's 13 Nov
  // list, point 3): skin alone or hair alone is 15 days, skin + hair is 30
  // (15 + 15). The website, the agent's brief, the daily material and the
  // certificate keep the published course length.
  const totalDays = s.course === "both" ? 30 : 15;
  const start = Date.parse(String(s.startISO || "") + "T00:00:00+05:30");
  const started = Number.isFinite(start) && start <= Date.now();
  const day = started ? Math.min(totalDays, Math.max(1, Math.ceil((Date.now() - start) / DAY))) : 0;
  const fee = Number(s.fee) || 0, paid = Number(s.paid) || 0;
  const balance = Math.max(0, fee - paid);

  // The things that have to happen, in the order they happen. Each one is
  // either done or it is not — nothing here is a guess.
  const steps = [
    { key: "seat",    label: "Seat reserve ayindi", done: true, at: s.created || 0 },
    { key: "form",    label: "Onboarding form",     done: !!s.onboarded },
    { key: "fee",     label: "Fee mottam",          done: fee > 0 && balance === 0,
      hint: balance ? "₹" + balance.toLocaleString("en-IN") + " balance" : "" },
    { key: "started", label: "Training modalu",     done: started, hint: started ? "" : (s.startISO || "") },
    { key: "done",    label: "Course ayipoyindi",   done: s.status === "completed" || (started && day >= totalDays) },
    { key: "cert",    label: "Certificate",         done: !!s.certNo, hint: s.certNo || "" },
  ];
  const doneCount = steps.filter((x) => x.done).length;

  return {
    months, totalDays, day, started,
    daysLeft: started ? Math.max(0, totalDays - day) : totalDays,
    percent: started ? Math.round((day / totalDays) * 100) : 0,
    balance, steps, doneCount, stepCount: steps.length,
    // one line the owner can read without doing any work
    where: s.status === "dropped" ? "Discontinue chesaru" + (s.statusReason ? " — " + s.statusReason : "")
      : s.status === "inactive" ? "Inactive" + (s.statusReason ? " — " + s.statusReason : "")
      : s.certNo ? "Certificate ichcham"
      : (started && day >= totalDays) || s.status === "completed" ? "Course ayipoyindi — certificate pending"
      : started ? `Training nadustondi — day ${day} / ${totalDays}`
      : s.status === "training" ? "Training nadustondi"
      : balance ? `Inka modalu kaledu · ₹${balance.toLocaleString("en-IN")} balance`
      : "Modalu kaledu — batch kosam chustunnaru",
  };
}

// Anywhere a student is handed back to the dashboard, the progress goes with
// them — otherwise recording a payment or issuing a certificate makes the
// progress line vanish until somebody reloads, which is exactly the moment
// they want to see it move.
// A discount is money the clinic chose not to collect (owner PDF 12 Nov,
// second copy, points 1, 2 and 4: hima paid ₹47,500 of ₹49,999 and the
// ₹2,499 left was waived). `fee` stays what the student owes in all, so
// every balance in the app, the receipts and the fee-reminder cron stays
// right without being taught about discounts; the list price is kept in
// `feeList`, the total waived in `discount`, and every discount with who
// gave it and when in `discounts`. A discount can never take the fee below
// what is already paid.
function applyDiscount(s, d, me, why) {
  d = Math.round(Number(d) || 0);
  if (!(d > 0)) return null;
  const list = Number(s.feeList != null ? s.feeList : s.fee) || 0;
  const total = (Number(s.discount) || 0) + d;
  if (list - total < (Number(s.paid) || 0)) return `Discount ekkuva — ₹${d.toLocaleString("en-IN")} isthe fee kattina ₹${(Number(s.paid) || 0).toLocaleString("en-IN")} kante takkuva avutundi`;
  s.feeList = list; s.discount = total; s.fee = list - total;
  s.discounts = (s.discounts || []).concat([{ amount: d, why: String(why || "").slice(0, 120), by: (me && me.name) || "", ts: Date.now() }]);
  if ((Number(s.paid) || 0) >= s.fee) s.feeCleared = true;
  return "";
}

// Days in class (owner PDF 12 Nov, second copy, point 3): the desk marks
// each student present or absent for a day; the card shows how many of
// each and how many class days since the start are still unmarked. Class
// days are Monday to Saturday, Eluru time.
const istDay = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
function attOf(s) {
  const att = s.att || {}, today = istDay(Date.now());
  let present = 0, absent = 0;
  for (const k of Object.keys(att)) { if (att[k] === "p") present++; else if (att[k] === "a") absent++; }
  let classDays = 0;
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(s.startISO || "")) ? String(s.startISO) : "";
  if (start && start <= today) {
    for (let t = Date.parse(start + "T12:00:00+05:30"); istDay(t) <= today && classDays < 400; t += 86400000) {
      if (new Date(t).getUTCDay() !== 0) classDays++;
    }
  }
  return { present, absent, unmarked: Math.max(0, classDays - present - absent), today: att[today] || "", day: today };
}
const withProgress = (s) => Object.assign({}, s, { progress: progressOf(s), attSum: attOf(s) });

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).end();
  const cfg = guard.kvConfig();
  if (!cfg) return json(res, 501, { error: "Storage not configured" });
  if (!secret()) return json(res, 501, { error: "STAFF_SECRET not configured" });
  const q = req.query || {}, b = (req.method === "POST" ? req.body : null) || {};
  const a = String(q.a || b.a || "");

  // ---------- public: onboarding form ----------
  if (a === "form") {
    const id = checkToken(q.t);
    if (!id) return json(res, 403, { error: "Invalid or expired link" });
    const s = await getSt(cfg, id);
    if (!s) return json(res, 404, { error: "Student not found" });
    const c = docs.course(s);
    return json(res, 200, { ok: true, id: s.id, name: s.name || "", phone: s.phone || "", course: s.course, courseName: c.name, courseTe: c.te,
      duration: s.duration || "1 month", fee: s.fee || c.offer, paid: s.paid || 0, batch: docs.BATCH, done: !!s.onboarded });
  }
  if (a === "submit") {
    if (req.method !== "POST") return json(res, 405, { error: "POST" });
    const id = checkToken(b.t);
    if (!id) return json(res, 403, { error: "Invalid or expired link" });
    const rl = await guard.rateLimit(cfg, `rl:acj:${guard.getIp(req)}`, 20, 3600);
    if (!rl.allowed) return json(res, 429, { error: "Too many submissions — try later" });
    const s = await getSt(cfg, id);
    if (!s) return json(res, 404, { error: "Student not found" });
    if (s.onboarded) return json(res, 409, { error: "Ee form already submit ayindi. Emaina marchalante mana team ki WhatsApp cheyandi." });
    const str = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
    if (!str(b.name, 80) || !/^[6-9]\d{9}$/.test(digits10(b.phone))) return json(res, 400, { error: "Name and a valid 10-digit mobile number are required" });
    Object.assign(s, {
      name: str(b.name, 80), guardian: str(b.guardian, 80), dob: str(b.dob, 20), gender: str(b.gender, 12),
      phone: digits10(b.phone), emergency: digits10(b.emergency), email: str(b.email, 80), address: str(b.address, 220),
      qualification: str(b.qualification, 80), background: str(b.background, 120), experience: str(b.experience, 40),
      idproof: str(b.idproof, 40), blood: str(b.blood, 6), duration: str(b.duration, 20) || s.duration || "1 month",
      docs: { photo: !!b.docPhoto, id: !!b.docId, qualification: !!b.docQual, experience: !!b.docExp, signed: false },
      status: s.status === "enquiry" ? "enrolled" : (s.status || "enrolled"),
    });
    if (b.photo && /^data:image\/(jpe?g|png);base64,/.test(String(b.photo)) && String(b.photo).length < 260000) s.photo = String(b.photo);
    await putSt(cfg, s);
    // documents + WhatsApp delivery (best effort; form must not fail on send errors)
    let built = {};
    try {
      built = await buildDocs(cfg, s, ["receipt", "admission", "idcard"]);
      s.onboarded = Date.now(); await putSt(cfg, s);
      const c = docs.course(s), bal = Math.max(0, (s.fee || c.offer) - (s.paid || 0));
      await waSend(cfg, s, `🎓 *Welcome to DermaLuxe Academy, ${s.name.split(" ")[0]}!*\n\nMee onboarding form submit ayindi ✅\n\n📚 Course: *${c.name}* (${s.duration})\n🗓 Batch ${docs.BATCH.no} — starts *${docs.BATCH.start}*\n🆔 Student ID: *${s.id}*\n💰 Paid: ₹${(s.paid || 0).toLocaleString("en-IN")} · Balance: ₹${bal.toLocaleString("en-IN")} (course starting roju)\n\nMee documents ikkada pampistunnanu 👇`, "Mee academy documents ready — 'hi' ani reply cheyandi, receipt & ID card pampistam.");
      if (built.receipt) await sendDoc(s, built.receipt, "🧾 Payment receipt · రసీదు", "payment receipt");
      if (built.admission) await sendDoc(s, built.admission, "📋 Admission form — print chesi sign chesi first day teesukuni randi.\nఅడ్మిషన్ ఫారం — ప్రింట్ చేసి సంతకం చేసి తీసుకురండి.", "admission form");
      if (built.idcard) await sendDoc(s, built.idcard, `🆔 Mee student ID card — ${s.id}. First day ki print chesi teesukuni randi.`, "student ID card");
      await waSend(cfg, s, `📄 *First day ki teesukuni raavalsinavi:*\n• Signed admission form (print)\n• 2 passport photos\n• Aadhaar/ID proof copy\n• Qualification certificate copy\n• Balance fee ₹${bal.toLocaleString("en-IN")}\n\n📍 ${docs.BRAND.addr}\n🕘 Mon–Sat · Sunday holiday\n\nRoju training material & tips ikkade WhatsApp lo vastayi 📚 Ready ga undandi!`, "First day checklist pampanu — 'hi' ani reply cheyandi.");
    } catch (e) {
      console.error("academy: docs/send", e && e.message);
      s.docsPending = true; await putSt(cfg, s).catch(() => {});
      await alertAdmins(`⚠️ *Academy: documents failed*\n${s.name} (${s.phone}) · ID ${s.id}\nForm submit ayindi kani receipt/admission/ID card generate avvaledu.\nError: ${(e && e.message) || "unknown"}\nDashboard → Students → "Resend docs" tho malli try cheyandi.`);
    }
    try {
      const push = require("./_push.js");
      if (push.enabled()) await push.notifyCap(cfg, "academy.view", {
        title: `🎓 Form submit ayindi — ${s.name}`,
        body: `${docs.course(s).name} · ${s.id} · documents WhatsApp lo pampamu`,
        tab: "students", data: { kind: "onboarded", id: s.id },
      });
    } catch (e) { console.error("push: onboarding", e && e.message); }
    await alertAdmins(`🎓 *Academy onboarding complete*\n${s.name} (${s.phone}) · ${docs.course(s).name} · ID ${s.id}\nPaid ₹${(s.paid || 0).toLocaleString("en-IN")} · Balance ₹${Math.max(0, (s.fee || docs.course(s).offer) - (s.paid || 0)).toLocaleString("en-IN")}`);
    return json(res, 200, { ok: true, id: s.id, files: built });
  }

  // ---------- staff ----------
  const me = staffUser(req);
  if (!me) return json(res, 401, { error: "Login required" });
  // Live powers, not the ones frozen into the login token: a role edit or a
  // revoked capability in the Control panel applies here on the next request.
  const staffMod = require("./staff.js");
  const auth = await staffMod.requireStaff(cfg, req);
  if (!auth.ok) return json(res, auth.code, { error: auth.error });
  me.role = auth.me.role; me.name = auth.me.name; me.phone = auth.me.phone;
  const can = auth.allow;
  if (!can("academy.view")) return json(res, 403, { error: "Mee role ki academy access ledu" });
  // One capability per action, so the owner can hand out fee entry without
  // handing out certificates (and so on) from the Control panel.
  const NEED = {
    create: "academy.edit", status: "academy.edit", attend: "academy.edit", note: "academy.edit", reopen: "academy.edit", link: "academy.edit", "move-batch": "academy.edit",
    pay: "academy.money", send: "academy.docs", material: "academy.material",
    certify: "academy.certify", delete: "academy.delete",
  };
  if (NEED[a] && !can(NEED[a])) {
    const why = {
      "academy.edit": "academy lo marpulu chese",
      "academy.money": "fee payment record chese",
      "academy.docs": "documents pampe",
      "academy.material": "material link ichche",
      "academy.certify": "certificate ichche",
      "academy.delete": "student ni teesese",
    }[NEED[a]];
    return json(res, 403, { error: `Mee role ki ${why} permission ledu` });
  }
  // The seat board: everyone who has shown interest in Batch 1, in one list,
  // with the person's stage worked out rather than guessed. Enquiries live in
  // the lead book, reserved seats live as student records, and the same person
  // is usually in both — so they are merged on phone number.
  if (a === "funnel") {
    const rlf = await guard.rateLimit(cfg, `rl:acf:${me.phone}`, 120, 3600);
    if (!rlf.allowed) return json(res, 429, { error: "Too many requests" });

    const [sr, lr, st, nt, oc, sby, sts, su] = await Promise.all([
      guard.kvCommand(cfg, ["LRANGE", LIST, "0", "299"]).catch(() => ({})),
      guard.kvCommand(cfg, ["LRANGE", "dl_leads", "0", "799"]).catch(() => ({})),
      guard.kvCommand(cfg, ["HGETALL", "dl_status"]).catch(() => ({})),
      guard.kvCommand(cfg, ["HGETALL", "dl_notes"]).catch(() => ({})),
      // Why an enquiry was closed, by whom and when — the desk asked to see
      // the reason on every "Vaddannaru" card (9 Nov PDF, point 8).
      guard.kvCommand(cfg, ["HGETALL", "dl_outcome"]).catch(() => ({})),
      guard.kvCommand(cfg, ["HGETALL", "dl_status_by"]).catch(() => ({})),
      guard.kvCommand(cfg, ["HGETALL", "dl_status_ts"]).catch(() => ({})),
      guard.kvCommand(cfg, ["HGETALL", "staff:users"]).catch(() => ({})),
    ]);
    const hash = (r) => {
      const a2 = (r && r.result) || {}, out = {};
      if (Array.isArray(a2)) { for (let i = 0; i + 1 < a2.length; i += 2) out[a2[i]] = a2[i + 1]; }
      else Object.assign(out, a2);
      return out;
    };
    const statuses = hash(st), notesBy = hash(nt), outcomes = hash(oc), statusBy = hash(sby), statusTs = hash(sts);
    const users = hash(su);
    const staffName = (ph) => { try { const u = JSON.parse(users[ph] || "null"); return (u && u.name) || ph || ""; } catch (e) { return ph || ""; } };

    const people = new Map();                       // phone → entry
    const put = (e) => {
      const prev = people.get(e.phone);
      people.set(e.phone, prev ? Object.assign(prev, e) : e);
    };

    // enquiries from the lead book
    for (const raw of (lr.result || [])) {
      let l = null; try { l = JSON.parse(raw); } catch (e) { continue; }
      if (!l || !/^academy/i.test(String(l.concern || ""))) continue;
      const phone = digits10(l.phone);
      if (!phone) continue;
      const key = `${l.ts}|${phone}`;
      let notes = []; try { notes = JSON.parse(notesBy[key] || "[]"); } catch (e) {}
      const prev = people.get(phone);
      if (prev && prev.enquiredAt && prev.enquiredAt <= l.ts) continue;   // keep the first enquiry
      put({
        phone, name: l.name || (prev && prev.name) || "Enquiry",
        interest: String(l.concern || "").replace(/^academy[\s:—-]*/i, "").slice(0, 60),
        src: l.src || l.type || "whatsapp",
        enquiredAt: l.ts, leadKey: key,
        leadStatus: statuses[key] || "new",
        lastNote: notes[0] ? { ts: notes[0].ts, by: notes[0].by, text: notes[0].text } : null,
        outcome: outcomes[key] || "",
        closedBy: statuses[key] === "closed" ? staffName(statusBy[key]) : "",
        closedAt: statuses[key] === "closed" ? Number(statusTs[key]) || 0 : 0,
      });
    }

    // reserved seats and enrolled students
    for (const id of (sr.result || [])) {
      const s2 = await getSt(cfg, id);
      if (!s2) continue;
      const phone = digits10(s2.phone);
      if (!phone) continue;
      const n2 = (s2.notes || [])[0];
      put({
        phone, name: s2.name, id: s2.id, course: s2.course, duration: s2.duration,
        fee: Number(s2.fee || 0), paid: Number(s2.paid || 0),
        batch: s2.batch || null,                        // which batch the seat is in — shown on the card
        startISO: s2.startISO || null,                  // and when that batch starts — the board lists batches by it (11 Nov, point 1)
        studentStatus: s2.status || "enrolled", onboarded: !!s2.onboarded,
        createdAt: s2.created || null,
        lastNote: n2 ? { ts: n2.ts, by: n2.by, text: n2.text } : undefined,
      });
    }

    // From _docs.BATCH, not typed again here: the same two dates are quoted to
    // patients by the WhatsApp agent and printed on the daily academy poster,
    // and they have to agree.
    const OFFER_ENDS = docs.BATCH.offerEndMs;
    const BATCH_STARTS = docs.BATCH.startMs;
    const now = Date.now();
    const days = (t) => Math.max(0, Math.ceil((t - now) / 86400000));

    const rows = Array.from(people.values()).map((p) => {
      const paid = Number(p.paid || 0);
      const dropped = p.studentStatus === "dropped" || p.leadStatus === "closed";
      // A student record the desk created holds a seat whether or not the fee
      // has started coming in (9 Nov); an enquiry-only record does not.
      const stage = dropped ? "lost" : (p.id && require("./_seats.js").holdsSeat({ status: p.studentStatus })) ? "reserved" : "enquiry";
      const touched = p.lastNote ? p.lastNote.ts : (p.enquiredAt || p.createdAt || 0);
      return Object.assign({}, p, {
        stage,
        paid,
        balance: Math.max(0, Number(p.fee || 0) - paid),
        lastTouch: touched,
        // an enquiry nobody has come back to is the whole point of this screen
        quietDays: touched ? Math.floor((now - touched) / 86400000) : null,
      });
    }).sort((a2, b2) => (b2.lastTouch || 0) - (a2.lastTouch || 0));

    const reserved = rows.filter((r) => r.stage === "reserved");
    // The same number the Leads tile and the agent use: THIS batch's reserved
    // rows, or the owner's typed count if that says more. A Batch #1 student
    // still shows under her own batch below; she does not take a Batch #2
    // seat (11 Nov, point 5). Money and the enquiry counts stay all-batch.
    const seatsMod = require("./_seats.js");
    const reservedNow = reserved.filter(seatsMod.inBatch);
    const seatsBooked = Math.max(reservedNow.length, await seatsMod.booked(cfg).catch(() => 0));
    const collected = reserved.reduce((n, r) => n + r.paid, 0);
    const pending = reserved.reduce((n, r) => n + r.balance, 0);

    return json(res, 200, {
      ok: true,
      rows,
      seats: { total: docs.BATCH.seats, booked: seatsBooked, left: Math.max(0, docs.BATCH.seats - seatsBooked) },
      // The batch this board is about, by number — so the heading can say
      // "Batch #2 · 10 Nov" instead of a date typed into the page.
      batch: { no: docs.BATCH.no, start: docs.BATCH.start, startISO: docs.BATCH.startISO, seats: docs.BATCH.seats },
      money: { collected, pending },
      counts: {
        reserved: reserved.length,
        enquiry: rows.filter((r) => r.stage === "enquiry").length,
        lost: rows.filter((r) => r.stage === "lost").length,
      },
      deadline: { offerDays: days(OFFER_ENDS), batchDays: days(BATCH_STARTS), offer: docs.BATCH.offerEnd, batch: docs.BATCH.start },
    });
  }

  if (a === "list") {
    const rl0 = await guard.rateLimit(cfg, `rl:acl:${me.phone}`, 120, 3600);
    if (!rl0.allowed) return json(res, 429, { error: "Too many requests" });
    const r = await guard.kvCommand(cfg, ["LRANGE", LIST, "0", "299"]).catch(() => ({}));
    const students = [];
    for (const id of (r.result || [])) {
      const s = await getSt(cfg, id);
      if (!s) continue;
      students.push({ id: s.id, name: s.name, phone: s.phone, course: s.course, duration: s.duration, status: s.status, statusReason: s.statusReason || "", statusBy: s.statusBy || "", statusAt: s.statusAt || 0,
        fee: s.fee, paid: s.paid, feeList: s.feeList, discount: s.discount || 0, attSum: attOf(s), batch: s.batch, created: s.created, onboarded: s.onboarded, startISO: s.startISO,
        certNo: s.certNo, grade: s.grade, docsPending: !!s.docsPending, notes: (s.notes || []).slice(0, 3),
        payments: (s.payments || []).map((p, i) => ({ i, amount: p.amount, mode: p.mode, ref: p.ref, ts: p.ts, by: p.by, voided: p.voided || null })),
        progress: progressOf(s) });
    }
    return json(res, 200, { ok: true, students, batch: docs.BATCH, courses: docs.COURSES });
  }
  if (req.method !== "POST") return json(res, 405, { error: "POST" });
  const rl = await guard.rateLimit(cfg, `rl:aca:${me.phone}`, 300, 3600);
  if (!rl.allowed) return json(res, 429, { error: "Too many requests" });

  if (a === "create") {
    const name = String(b.name || "").trim().slice(0, 80), phone = digits10(b.phone);
    const cKey = ["skin", "hair", "both"].includes(String(b.course)) ? String(b.course) : "skin";
    if (!name || !/^[6-9]\d{9}$/.test(phone)) return json(res, 400, { error: "Name + valid 10-digit mobile required" });
    const c = docs.COURSES[cKey];
    const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
    let id = "";
    for (let i = 0; i < 6 && !id; i++) {
      const seq = await guard.kvCommand(cfg, ["INCR", "acad:seq"]).catch(() => ({}));
      const cand = "DLA-" + String(1000 + Number(seq && seq.result ? seq.result : Math.floor(Math.random() * 8999) + 1)).slice(-4);
      if (!(await getSt(cfg, cand))) id = cand;
    }
    if (!id) return json(res, 500, { error: "Could not allocate a student ID — try again" });
    const paid0 = Math.min(num(b.paid, 0), 1000000);
    const s = { id, name, phone, course: cKey, duration: String(b.duration || "1 month"), fee: num(b.fee, c.offer),
      paid: paid0, paidOn: paid0 ? Date.now() : null, payMode: String(b.payMode || "UPI"), payRef: String(b.payRef || "").slice(0, 40),
      payments: paid0 ? [{ amount: paid0, mode: String(b.payMode || "UPI"), ref: String(b.payRef || "").slice(0, 40), ts: Date.now(), by: me.name }] : [],
      status: "enrolled", batch: docs.BATCH.no, startISO: String(b.startISO || docs.BATCH.startISO),
      created: Date.now(), createdBy: me.name, joined: Date.now(), validTill: "31 Dec 2026", files: {} };
    if (Number(b.discount) > 0) {
      const bad = applyDiscount(s, b.discount, me, "admission");
      if (bad) return json(res, 400, { error: bad });
    }
    await putSt(cfg, s);
    await guard.kvCommand(cfg, ["LPUSH", LIST, id]);
    const url = `${BASE}/academy-join.html?t=${linkToken(id)}`;
    const bal = Math.max(0, s.fee - s.paid);
    await waSend(cfg, s, `🎓 *Welcome to DermaLuxe Academy!*\n\n${name} garu, mee seat ${docs.COURSES[cKey].name} (${cKey === "both" ? 30 : 15} rojulu) ki reserve ayindi ✅\n🆔 Student ID: *${id}*\n🗓 Batch ${docs.BATCH.no} — starts *${docs.BATCH.start}*\n💰 Paid ₹${s.paid.toLocaleString("en-IN")} · Balance ₹${bal.toLocaleString("en-IN")} (course starting roju)\n\n📝 *Onboarding form fill cheyandi* (2 nimishalu):\n${url}\n\nForm submit chesaka receipt, admission form, ID card anni ikkade vastayi 📄`,
      `Mee academy seat confirm ayindi (ID ${id}). Onboarding form fill cheyandi.`,
      { name: "academy_welcome", params: [name.split(" ")[0], id, c.name, docs.BATCH.start], urlSuffix: linkToken(id) });
    if (s.paid > 0) {
      try { const f = await buildDocs(cfg, s, ["receipt"]); if (f.receipt) await notify.sendWaDocLink(phone, f.receipt.url, f.receipt.name, "🧾 Advance payment receipt · రసీదు"); }
      catch (e) { console.error("receipt", e && e.message); await alertAdmins(`⚠️ Academy: receipt generate avvaledu — ${s.name} (${s.id}). Dashboard lo "Resend docs" try cheyandi.`); }
    }
    return json(res, 200, { ok: true, student: withProgress(s), formUrl: url });
  }

  const s = await getSt(cfg, String(b.id || ""));
  if (!s) return json(res, 404, { error: "Student not found" });

  if (a === "pay") {
    const amt = Math.round(Number(b.amount || 0)), disc = Math.round(Number(b.discount || 0));
    if (amt < 0 || disc < 0) return json(res, 400, { error: "amount cannot be negative" });
    if (!(amt > 0) && !(disc > 0)) return json(res, 400, { error: "amount or discount required" });
    if (disc > 0) {
      // the payment is counted first, so a discount that clears the rest
      // together with today's payment is allowed
      const trial = Object.assign({}, s, { paid: Number(s.paid || 0) + amt });
      const bad = applyDiscount(trial, disc, me, b.reason);
      if (bad) return json(res, 400, { error: bad });
      applyDiscount(s, disc, me, b.reason);
    }
    // More than is owed is refused. On 19 Nov three payments (₹47,500 +
    // ₹9,999 + ₹47,500) were entered against a student who had already paid
    // ₹47,500 of ₹49,999, and her card read "Paid ₹1,52,499" (desk PDF, 30
    // Nov, point 2). A mistaken entry is undone with "void", not by more.
    if (amt > 0 && Number(s.paid || 0) + amt > Number(s.fee || 0)) {
      const left = Math.max(0, Number(s.fee || 0) - Number(s.paid || 0));
      return json(res, 400, { error: left ? `Balance ₹${left.toLocaleString("en-IN")} matrame undi — ₹${amt.toLocaleString("en-IN")} fee kante ekkuva` : "Fee motham already kattesaru — inka payment record cheyyalemu" });
    }
    if (amt > 0) {
      s.paid = Number(s.paid || 0) + amt; s.paidOn = Date.now(); s.payMode = String(b.mode || s.payMode || "UPI"); s.payRef = String(b.ref || "").slice(0, 40);
      s.payments = (s.payments || []).concat([{ amount: amt, mode: s.payMode, ref: s.payRef, ts: Date.now(), by: me.name }]);
    }
    if (s.paid >= (s.fee || 0)) s.feeCleared = true;
    await putSt(cfg, s);                       // money is recorded first and never lost
    if (!(amt > 0)) {
      // A discount alone: no money came, so no receipt — the owner hears of it.
      try {
        const push = require("./_push.js");
        if (push.enabled()) await push.notifyCap(cfg, "academy.view", {
          title: `🏷 Discount — ${s.name}`,
          body: `₹${disc.toLocaleString("en-IN")} by ${me.name} · ${s.id} · balance ₹${Math.max(0, (s.fee || 0) - s.paid).toLocaleString("en-IN")}`,
          tab: "students", data: { kind: "payment", id: s.id }, exceptPhone: me.phone,
        });
      } catch (e) { console.error("push: academy discount", e && e.message); }
      return json(res, 200, { ok: true, student: withProgress(s), receipt: null });
    }
    try {
      const push = require("./_push.js");
      if (push.enabled()) await push.notifyCap(cfg, "academy.view", {
        title: `💰 Fee received — ${s.name}`,
        body: `₹${amt.toLocaleString("en-IN")} ${s.payMode || ""}${disc ? " + ₹" + disc.toLocaleString("en-IN") + " discount" : ""} · ${s.id} · balance ₹${Math.max(0, (s.fee || 0) - s.paid).toLocaleString("en-IN")}`,
        tab: "students", data: { kind: "payment", id: s.id }, exceptPhone: me.phone,
      });
    } catch (e) { console.error("push: academy pay", e && e.message); }
    let receipt = null, warn = null;
    try {
      const f = await buildDocs(cfg, s, ["receipt"], { payment: { no: `R-${s.id}-${s.payments.length}`, amount: amt, mode: s.payMode, ref: s.payRef, label: b.label || (s.feeCleared ? "Course fee (balance)" : "Part payment"), ts: Date.now() } });
      receipt = f.receipt || null;
      if (receipt) await sendDoc(s, receipt, `🧾 Receipt — ₹${amt.toLocaleString("en-IN")} received. ${s.feeCleared ? "Fee fully paid ✅" : "Balance ₹" + Math.max(0, s.fee - s.paid).toLocaleString("en-IN")}`, "payment receipt");
    } catch (e) {
      console.error("academy: pay receipt", e && e.message);
      warn = "Payment record ayindi ✅ kani receipt generate avvaledu — 'Resend docs' tho malli try cheyandi.";
    }
    return json(res, 200, { ok: true, student: withProgress(s), receipt, warn });
  }
  // A payment entered by mistake (desk PDF, 30 Nov, points 2 and 4). Only
  // the owner can undo one, with a reason. Nothing is deleted: the entry
  // stays in the student's record marked void, with who and why, and the
  // same goes into the team audit — the house rule for money.
  if (a === "void") {
    if (me.role !== "owner") return json(res, 403, { error: "Payment cancel cheyyagaligedi owner matrame" });
    const i = Number(b.idx), why = String(b.reason || "").trim().slice(0, 120);
    const p = Array.isArray(s.payments) && Number.isInteger(i) ? s.payments[i] : null;
    if (!p) return json(res, 404, { error: "Aa payment entry ledu" });
    if (p.voided) return json(res, 400, { error: "Aa entry already cancel chesaru" });
    if (!why) return json(res, 400, { error: "Enduku cancel chestunnaro cheppandi" });
    p.voided = { by: me.name, ts: Date.now(), why };
    s.paid = Math.max(0, Number(s.paid || 0) - (Number(p.amount) || 0));
    s.feeCleared = Number(s.fee || 0) > 0 && s.paid >= Number(s.fee || 0);
    await putSt(cfg, s);
    await guard.kvCommand(cfg, ["LPUSH", "staff:audit", JSON.stringify({ ts: Date.now(), by: me.name, phone: me.phone, what: `Academy: ${s.name} (${s.id}) payment ₹${Number(p.amount || 0).toLocaleString("en-IN")} cancel — ${why}`.slice(0, 200) })]).catch(() => {});
    await guard.kvCommand(cfg, ["LTRIM", "staff:audit", "0", "199"]).catch(() => {});
    return json(res, 200, { ok: true, student: withProgress(s) });
  }
  if (a === "send") {
    const ALLOW = ["receipt", "admission", "idcard", "certificate"];
    const raw = Array.isArray(b.which) ? b.which : [b.which || "admission"];
    const which = raw.map((x) => String(x)).filter((x) => ALLOW.includes(x));
    if (!which.length) return json(res, 400, { error: "which must be one of " + ALLOW.join(", ") });
    // a certificate is a certificate however it is requested
    if (which.includes("certificate") && !can("academy.certify"))
      return json(res, 403, { error: "Certificate ivvagaligedi academy.certify power unna vallake" });
    let f;
    try { f = await buildDocs(cfg, s, which); }
    catch (e) { console.error("academy: send", e && e.message); return json(res, 200, { ok: false, warn: "Documents generate avvaledu — konchem sepu tarvata malli try cheyandi." }); }
    for (const k of which) {
      const d = f[k]; if (!d) continue;
      const cap = k === "certificate" ? "🎓 Mee DermaLuxe Academy certificate — congratulations!" : k === "receipt" ? "🧾 Payment receipt" : k === "idcard" ? `🆔 Mee student ID card — ${s.id}` : "📋 Admission form";
      await sendDoc(s, d, cap, k === "idcard" ? "student ID card" : k === "certificate" ? "certificate" : k === "receipt" ? "payment receipt" : "admission form");
    }
    return json(res, 200, { ok: true, files: f });
  }
  if (a === "certify") {
    const seq = await guard.kvCommand(cfg, ["INCR", "acad:certseq"]).catch(() => ({ result: 1 }));
    s.certNo = `DLA/2026/${String(1000 + Number(seq.result || 1)).slice(-4)}`;
    s.grade = String(b.grade || "A").slice(0, 3); s.issued = Date.now(); s.status = "completed";
    await putSt(cfg, s);
    let f = {};
    try { f = await buildDocs(cfg, s, ["certificate"]); }
    catch (e) { console.error("academy: certify", e && e.message); return json(res, 200, { ok: false, student: s, warn: "Certificate generate avvaledu — malli try cheyandi." }); }
    if (f.certificate) {
      await waSend(cfg, s, `🎉 *Congratulations ${s.name.split(" ")[0]} garu!*\n\nMeeru ${docs.course(s).name} course successfully complete chesaru 🎓\nCertificate No: *${s.certNo}* · Grade: *${s.grade}*\n\nMee certificate ikkada 👇`, "Mee DermaLuxe Academy certificate ready — 'hi' ani reply cheyandi.");
      const certOk = await notify.sendWaDocLink(s.phone, f.certificate.url, f.certificate.name, "🎓 DermaLuxe Academy — Certificate of Completion");
      if (!certOk) await notify.sendAcademyTemplate(s.phone, "academy_certificate", [String(s.name || "").split(" ")[0], docs.course(s).name, s.certNo, s.grade], f.certificate.id, "Mee certificate ready — 'hi' ani reply cheyandi.");
      await notify.sendWa(s.phone, `💼 Job opportunities mana clinics lo unnayi — interested ayithe ikkade reply cheyandi.\nAlumni group lo kotha protocols, refresher sessions & job openings share chestam. All the best! 🌟`);
    }
    return json(res, 200, { ok: true, student: withProgress(s), certificate: f.certificate });
  }
  // Where a student stands, set by hand (owner PDF 12 Nov, point 2): a seat
  // booked, active, training going on, inactive, discontinued, completed.
  // Inactive and discontinued need a reason — "not interested to attend
  // classes" is the owner's example — and the reason stays beside the
  // status with who set it and when; the earlier ones are kept in a log,
  // because a record people rely on is never overwritten without a trace.
  if (a === "status") {
    const st = String(b.status || "");
    if (!STATUSES.includes(st)) return json(res, 400, { error: "bad status — one of " + STATUSES.join(", ") });
    const reason = String(b.reason || "").trim().slice(0, 160);
    if (NEEDS_REASON.includes(st) && !reason) return json(res, 400, { error: "Reason raayandi — enduku " + (STATUS_LABEL[st] || st) + " ani" });
    if (s.status !== st || (reason && reason !== s.statusReason)) {
      s.statusLog = [{ from: s.status || "", to: st, reason, by: me.name, ts: Date.now() }].concat(s.statusLog || []).slice(0, 20);
    }
    s.status = st; s.statusReason = NEEDS_REASON.includes(st) ? reason : (reason || ""); s.statusBy = me.name; s.statusAt = Date.now();
    await putSt(cfg, s);
    return json(res, 200, { ok: true, student: withProgress(s) });
  }
  // Batch 1 (20 October) never ran; it moved to 10 November. A student
  // admitted for it still carries the old date, and on 7 Nov the screen said
  // "day 19 / 30" for training that had not begun. One tap moves them to the
  // batch that is actually starting.
  if (a === "attend") {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.day || "")) ? String(b.day) : istDay(Date.now());
    if (day > istDay(Date.now())) return json(res, 400, { error: "Repati attendance ippude pettalemu" });
    const mark = String(b.mark || "");
    if (!["p", "a", ""].includes(mark)) return json(res, 400, { error: "mark: p, a or empty" });
    s.att = Object.assign({}, s.att || {});
    if (mark) s.att[day] = mark; else delete s.att[day];
    s.attLog = [{ day, mark, by: me.name, ts: Date.now() }].concat(s.attLog || []).slice(0, 120);
    await putSt(cfg, s);
    return json(res, 200, { ok: true, student: withProgress(s) });
  }
  if (a === "move-batch") {
    s.batch = docs.BATCH.no; s.startISO = docs.BATCH.startISO;
    await putSt(cfg, s);
    return json(res, 200, { ok: true, student: withProgress(s) });
  }
  if (a === "link") return json(res, 200, { ok: true, url: `${BASE}/academy-join.html?t=${linkToken(s.id)}` });
  if (a === "material") {
    const t = encodeURIComponent(linkToken(s.id));
    const track = String(s.course) === "hair" ? "hair" : "skin";
    const day = Math.max(1, Math.min(30, Number(b.day || 1)));
    return json(res, 200, { ok: true, paid: Number(s.paid) > 0,
      day: `${BASE}/api/material?t=${t}&track=${track}&day=${day}`,
      day1: `${BASE}/api/material?t=${t}&track=${track}&day=1` });
  }
  if (a === "note") {
    const t = String(b.text || "").trim().slice(0, 300);
    if (t) { s.notes = [{ ts: Date.now(), by: me.name, text: t }].concat(s.notes || []).slice(0, 30); await putSt(cfg, s); }
    return json(res, 200, { ok: true, notes: s.notes || [] });
  }
  if (a === "reopen") {                         // let a student fill the form again
    s.onboarded = 0; await putSt(cfg, s);
    return json(res, 200, { ok: true, url: `${BASE}/academy-join.html?t=${linkToken(s.id)}` });
  }
  if (a === "delete") {
    // capability, not a hardcoded role — see NEED above
    await guard.kvCommand(cfg, ["LREM", LIST, "1", s.id]).catch(() => {});
    await guard.kvCommand(cfg, ["DEL", `acad:st:${s.id}`]).catch(() => {});
    return json(res, 200, { ok: true });
  }
  return json(res, 400, { error: "Unknown action" });
};
module.exports.linkToken = linkToken;
module.exports.buildDocs = buildDocs;
module.exports.getSt = getSt;
module.exports.putSt = putSt;
module.exports.STATUSES = STATUSES;
module.exports.STATUS_LABEL = STATUS_LABEL;
module.exports.NEEDS_REASON = NEEDS_REASON;
