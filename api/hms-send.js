// /api/hms-send — the hospital system (HMS) says what happened at the desk, and
// DermaLuxe's own number tells the patient: a bill, a prescription, a
// follow-up date. The clinic's number sits in a different WhatsApp account from
// the other Medicare clinics, so HMS cannot send from it itself.
//
// Public on purpose (the HMS server has no staff login), but nothing is
// believed without the HMAC of "<timestamp>.<body>" made with HMS_SEND_SECRET,
// no more than five minutes old.
//
// Until HMS_SEND_MODE is "live" only the owners' numbers receive anything.
// No medicine, test or diagnosis is ever in the message: families share phones.
const crypto = require("crypto");
const guard = require("./_guard.js");
const notify = require("./_notify.js");
const inbox = require("./_inbox.js");
const medplan = require("./_medplan.js");

const MAX_PDF = 3 * 1024 * 1024;
const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);
const clean = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n || 60);

const KINDS = {
  bill: {
    need: ["billNo", "amount", "paid", "balance"],
    template: (b) => (b.pdf ? "dl_bill_pdf_v1" : "dl_bill_v1"),
    file: (b) => `Bill-${clean(b.billNo, 30).replace(/[^\w-]+/g, "-")}.pdf`,
    params: (b, name) => [name, clean(b.billNo), clean(b.amount), clean(b.paid), clean(b.balance)],
    chat: (p) => `🧾 ${p[0]} garu, mee bill ${p[1]}: Rs. ${p[2]}, chellinchindi Rs. ${p[3]}, balance Rs. ${p[4]}.`,
  },
  receipt: {
    need: ["amount", "date"],
    template: () => "dl_receipt_v1",
    params: (b, name) => [name, clean(b.amount), clean(b.date)],
    chat: (p) => `🧾 ${p[0]} garu, ${p[2]} na mee payment Rs. ${p[1]} andindi.`,
  },
  rx: {
    need: ["visitDate", "pdf"],
    template: () => "dl_rx_v1",
    file: (b) => `Prescription-${clean(b.visitDate, 20).replace(/[^\w-]+/g, "-")}.pdf`,
    params: (b, name) => [name, clean(b.visitDate)],
    chat: (p) => `📄 ${p[0]} garu, ${p[1]} visit prescription pampamu.`,
  },
  followup: {
    need: ["date"],
    template: () => "dl_followup_v1",
    params: (b, name) => [name, clean(b.date)],
    chat: (p) => `🗓️ ${p[0]} garu, mee follow-up visit date ${p[1]}.`,
  },
};

async function rawBody(req) {
  if (typeof req.rawBody === "string" || Buffer.isBuffer(req.rawBody)) return String(req.rawBody);
  if (req.readable && !req.readableEnded) {
    const chunks = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    return Buffer.concat(chunks).toString("utf8");
  }
  return typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
}

function signed(raw, ts, sig) {
  const secret = process.env.HMS_SEND_SECRET || "";
  if (secret.length < 24 || !(Math.abs(Date.now() - Number(ts)) < 5 * 60000)) return false;
  const want = Buffer.from("sha256=" + crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex"));
  const got = Buffer.from(String(sig || ""));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

async function upload(pdf, filename) {
  const phoneId = String(process.env.WA_PHONE_ID_ALLOWLIST || "1237387512796539").split(",")[0].trim();
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append("file", new Blob([pdf], { type: "application/pdf" }), filename);
  const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/media`, {
    method: "POST", headers: { Authorization: `Bearer ${process.env.WA_CLOUD_TOKEN}` }, body: form,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) console.error("hms-send: upload failed", r.status);
  return r.ok ? d.id || "" : "";
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST" });
  if (!process.env.HMS_SEND_SECRET) return res.status(501).json({ error: "not configured" });
  const raw = await rawBody(req);
  if (!signed(raw, req.headers["x-dl-timestamp"], req.headers["x-dl-signature"])) return res.status(401).json({ error: "bad signature" });
  const cfg = guard.kvConfig();
  if (!cfg) return res.status(501).json({ error: "Storage not configured" });
  let b = {}; try { b = JSON.parse(raw); } catch (e) { return res.status(400).json({ error: "bad body" }); }

  // A medicine schedule is not a message: it is stored, and _medplan.js asks
  // the patient. Sending the same one again only overwrites it.
  if (b.kind === "medplan") {
    const to = ten(b.phone);
    if (to.length !== 10) return res.status(400).json({ error: "phone is needed" });
    if (process.env.HMS_SEND_MODE !== "live" && !guard.ownerPhones().map(ten).includes(to)) return res.status(200).json({ ok: false, skipped: "test mode: owner numbers only" });
    if (await guard.setHas(cfg, "optout", to)) return res.status(200).json({ ok: false, skipped: "patient asked for no messages" });
    await guard.kvCommand(cfg, ["SET", `hms:pt:${to}`, "1", "EX", String(365 * 86400)]).catch(() => {});
    return res.status(200).json(Object.assign({ ok: true }, await medplan.save(cfg, to, b, Date.now())));
  }

  const kind = Object.prototype.hasOwnProperty.call(KINDS, b.kind) ? KINDS[b.kind] : null;
  const ph = ten(b.phone);
  const id = String(b.id || "").replace(/[^\w:.-]/g, "").slice(0, 80);
  if (!kind || ph.length !== 10 || !id) return res.status(400).json({ error: "kind, phone and id are needed" });
  const missing = kind.need.filter((k) => !clean(b[k]));
  if (missing.length) return res.status(400).json({ error: "missing: " + missing.join(", ") });
  let pdf = null;
  if (b.pdf) {
    pdf = Buffer.from(String(b.pdf), "base64");
    if (pdf.length > MAX_PDF || pdf.slice(0, 4).toString() !== "%PDF") return res.status(400).json({ error: "pdf must be a PDF under 3 MB" });
  }

  const skip = (why) => res.status(200).json({ ok: false, skipped: why });
  if (process.env.HMS_SEND_MODE !== "live" && !guard.ownerPhones().map(ten).includes(ph)) return skip("test mode: owner numbers only");
  if (await guard.setHas(cfg, "optout", ph)) return skip("patient asked for no messages");
  if (!(await guard.rateLimit(cfg, `rl:hms:${guard.today()}`, 500, 86400)).allowed) return res.status(429).json({ error: "daily limit" });

  // HMS retries: the same id is sent once.
  const once = `hms:sent:${id}`;
  const nx = await guard.kvCommand(cfg, ["SET", once, "1", "NX", "EX", String(30 * 86400)]);
  if (!nx || !nx.result) return res.status(200).json({ ok: true, duplicate: true });

  const name = clean(b.name, 40) || "andi";
  const params = kind.params(b, name);
  let opts;
  if (pdf) {
    const filename = kind.file(b);
    const mediaId = await upload(pdf, filename).catch(() => "");
    if (!mediaId) { await guard.kvCommand(cfg, ["DEL", once]).catch(() => {}); return res.status(502).json({ ok: false, error: "pdf upload failed" }); }
    opts = { documentId: mediaId, filename };
  }
  const sent = await notify.sendWaTemplate(ph, kind.template(b), params, "en", opts);
  if (!sent.ok) { await guard.kvCommand(cfg, ["DEL", once]).catch(() => {}); return res.status(502).json({ ok: false, error: sent.msg || "send failed" }); }

  // In the patient's thread, so the desk and the agent know what was said, but
  // not to the top of Chats: a day of bills would bury the enquiries.
  await inbox.log(cfg, ph, { dir: "out", text: kind.chat(params), by: "clinic", via: "desk", quiet: true }).catch(() => {});
  await guard.kvCommand(cfg, ["SET", `hms:pt:${ph}`, "1", "EX", String(365 * 86400)]).catch(() => {});
  return res.status(200).json({ ok: true });
};
