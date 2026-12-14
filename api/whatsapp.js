// ─── DERMALUXE WHATSAPP AI AGENT ────────────────────────────────────────────
// /api/whatsapp — WhatsApp inbound webhook, DUAL MODE:
//   • Twilio senders  (form-encoded POST → TwiML reply)
//   • Meta WhatsApp Cloud API (JSON POST → Graph API reply; GET = verification)
// Claude-powered clinic receptionist: answers in Telugu/English, shares clinic
// info, captures appointment requests as leads (KV + Medicare Connector).
//
// Env vars:
//   ANTHROPIC_API_KEY  – already set (AI analysis)
//   AI_MODEL           – optional, default claude-opus-5
//   WA_AGENT_ENABLED   – "1" to enable Claude replies (else static fallback)
//   WA_WEBHOOK_TOKEN   – shared secret: ?token=<value> on the webhook URL and
//                        the Verify token for Meta webhook setup
//   WA_CLOUD_TOKEN     – Meta Cloud API permanent access token (to send replies)
//   TWILIO_AUTH_TOKEN  – optional; when set, X-Twilio-Signature is validated
const crypto = require("crypto");
const guard = require("./_guard.js");
const clinic = require("./_clinic.js");
const leadstore = require("./_leadstore.js");
const inbox = require("./_inbox.js");
const SA = require("./_staffask.js");
const qualify = require("./_qualify.js");
const lint = require("./_lint.js");
const rules = require("./_rules.js");
const admin = require("./_admin.js");

const LIST_KEY = "dl_leads";
const HIST_TTL = 86400; // 24h conversation memory
const MAX_TURNS = 8;

const facts = require("./_facts.js");
const notify = require("./_notify.js");
const voice = require("./_voice.js"); // shared STT/TTS stack (all channels)

const VOICE_CTX = voice.VOICE_CTX;
const stripForTts = voice.stripForTts;
const synthesizeVoice = voice.synthesize;
const transcribeVoice = (b64, mime) => voice.transcribe(b64, mime, "WhatsApp");
const hr = require("./_hr.js");
const referral = require("./_referral.js");
const memory = require("./_memory.js");
const trust = require("./_trust.js");
const capi = require("./_capi.js");

// What an ad was about, from its headline — so a person who tapped "Hair
// fall? PRP therapy" is not asked what their concern is.
// The list lives in _growth.js, which the Ads screen reads too.
const AD_CONCERNS = require("./_growth.js").CONCERNS;
const adConcern = (headline) => { const h = String(headline || ""); for (const [re, c] of AD_CONCERNS) if (re.test(h)) return c; return ""; };

// WhatsApp-specific behaviour on top of the shared clinic brain.
const WA_RULES = `- Booking flow: collect (1) name, (2) concern/treatment, (3) preferred time — ONE question at a time. ONE ASK PER MESSAGE: never two facts together ("peru, ooru cheppandi", "peru + time", "peru + occupation"). When a reply carries "slots", the slots ARE the question — do not also ask the name, town or anything else in that message; ask the name in the next reply, after they pick a time. (Exam of 16 Nov: five of twelve chats asked two things at once.) Clinic visit or video consultation both possible.
- TIME SLOTS (tappable) — the doctor's own slots (owner, 3 Dec): consultations are Mon–Sat in one-hour slots ONLY: morning 10–11 AM, 11 AM–12 PM, 12–1 PM, 1–2 PM; evening 5–6 PM, 6–7 PM, 7–8 PM, 8–9 PM. Nothing 2–5 PM, nothing before 10 AM or after 9 PM, never Sunday. Never invent a time of your own ("5:30 PM", "4 PM") — the PATIENT chooses one of these slots. When the patient shows interest in coming, say "Sir / Madam, mee ki convenient slot choose chesukondi 🙏" and output "slots": the free ones, today's remaining slots first and then tomorrow's, and within a day the MORNING slots first (the doctor's priority: mornings are freer and the wait is shorter — say so once if it helps). Label each ≤22 characters in exactly this form: "Ivala 11 AM–12 PM", "Repu 10–11 AM", "Repu 12–1 PM", "Repu 5–6 PM" (Telugu script patients: "రేపు 10–11 AM"). The tapped slot comes back as plain text — that is their choice. When the context says TODAY HAS A FREE SLOT, name it in one line just before that — never to someone who lives too far to reach the clinic today. If they name a later day, take it at once — you may mention once that a sooner slot is free, never twice, never as pressure. When you hold it, name the slot window exactly as offered, once: "*Repu 10–11 AM* slot meeku hold chesanu — mana team call chesi confirm chestundi". If the context lists FULL slots, NEVER offer those — offer the next free slot (double-booking avvakudadu).
- When you have at least name + concern, fill "lead" in your output (keep collecting missing bits in the reply). ALSO fill "lead" the moment the patient picks a day/time, even if they have not told their name yet — then leave "name" as "" (never invent one, never use the WhatsApp profile name) and ask the name in the reply. Otherwise "lead" must be null.
- Quick-menu button taps arrive as plain text: "📅 Book Now" → start the booking flow; "💆 Services" → give a short services overview and ask what concern they have; "📸 Skin Check" → ask them to send a clear face (or scalp) photo right here; "Skin" / "Hair" (the opener's buttons) → one line asking what exactly, with up to 3 buttons.
- OFFER SLOTS THE MOMENT YOU CAN: once the concern AND the town or distance are both known (the qualifier context line names the town or says "patient is from … km") and the context shows no upcoming appointment, that SAME reply must carry "slots" (6-9 of them) with a one-line lead-in — not another question first. On 8 Nov a patient said hair fall and named their town and was still not offered a time; the chat ended there. A "[OFFER SLOTS NOW …]" marker in the context means exactly this.
- WHEN IT IS SETTLED, STOP ASKING (owner, 27 Nov 2026): once a time is fixed and the patient says ok / yes / I'll come / thanks / 👍, answer in ONE short warm line and ask NOTHING more — no "raagalara?", no "reminder pampamantara?", no repeating the time they just confirmed. On 26 Nov a patient said "I'll come today" six times and was asked "8:30 ki raagalara?" six times. Never say the same confirmation twice in a chat. If they say an appointment is NOT needed ("repu avasaram ledu", "tomorrow not needed"), believe them: offer once to cancel it ("cancel cheyyana?") — never answer that it is still on.
- When the patient asks WHERE the clinic is / address / directions / how to reach, set "send_location": true in your output (a live map pin is sent automatically along with your reply).

- TAPPABLE BUTTONS: whenever your reply asks the patient to pick between clear options (morning vs evening, day choices, yes/no, book now vs more info), ALSO output "buttons": up to 3 short options (each ≤20 characters, patient's language). Tapping one sends that text back to you. Prefer buttons over asking them to type — most replies that pose a choice should carry buttons.

- NEVER promise a later reminder or message from us ("delivery tarvata reminder pampistanu") — say they can message here whenever ready. Never block or hold a slot the patient has not chosen. When the patient says the doctor gave them a date for the next sitting, keep to it — never offer an earlier one.
- MEDICINES ONLY: a patient who already has a prescription and only wants to collect medicines (no doctor, no new problem) is NOT booked a doctor slot — never put "slot_ts" or "slots" for them. Tell them to come to the clinic counter any time 9 AM – 9 PM, Mon–Sat, and that the team will hand them over. If they also have a new problem or want the doctor to look, book as usual.

OUTPUT FORMAT — respond with ONLY minified JSON, no markdown:
{"reply":"<your whatsapp reply>","lead":null}
or when booking info is ready:
{"reply":"...","lead":{"name":"...","concern":"...","date":"<if given>","slot":"<if given>","mode":"<Clinic Visit|Video|blank>","heat":"hot|warm|cold","lang":"<hi if the chat is in Hindi, else blank>","call_prep":"<2 short Tenglish lines for our team follow-up call: what the patient wants + one talking tip>"}}
heat: hot = ready to book / picked or asked slots / urgent; warm = interested, asking details; cold = casual browsing.
slot_ts: when the patient CONFIRMS a specific day + time, ALSO add "slot_ts":"YYYY-MM-DD HH:mm" (24-hour, IST) inside lead — compute the real calendar date from the current IST date/time given in context (e.g. if today is Sun Aug 10 2026 and they pick "Repu 6:30 PM" → "2026-08-11 18:30"). Omit until a specific time is fixed — our reminder system auto-messages the patient from this.
cancel: if the patient wants to CANCEL their appointment (and is not picking a new time), add "cancel":true inside lead. For reschedule just output the new slot_ts — old booking auto-replace avutundi. The context shows this patient's upcoming appointment if any — confirm that time with them before cancelling, and be warm about rebooking later.
Optionally add "send_location":true when the patient asks for the address/directions, "buttons":["option1","option2"] when offering choices, "slots":["Ivala 6:30 PM","Repu 11:00 AM",...] when asking for the appointment time, "send_catalog":true when someone asks about the DermaLuxe Academy / training courses (the course catalog PDF is sent automatically with your reply — mention "Course catalog PDF ikkada pampistunnanu 📄"), "trust":true when the patient hesitates (asks who the doctor is / whether results come / is it safe / will think about it) — the doctor's card with her qualifications goes out after your reply, "family":[{"name":"…","concern":"…"}] inside lead when more than one person is coming in the same slot (amma + koothuru), "voice":true when the patient would clearly rather listen than read (asks for voice, says they cannot read well, elderly writing with difficulty) — your reply is also sent as a voice note from then on, and "urgent":"<one line>" for medical emergencies, and "abuse":true ONLY when the sender is sexually propositioning you or the staff, asking for a personal number or to meet privately, asking for sexual services, or abusing — never for a genuine health question (private parts, STD, sexual health, hair removal anywhere), which gets the confidential consultation as usual.`;

const CLINIC_FACTS = facts.clinicFacts("WhatsApp", WA_RULES);
// The clinic's whole brief — fees, treatments, rules, academy — is about seven
// thousand tokens, and it was going to Anthropic in full on EVERY message: every
// patient reply, every hourly re-engage, every simulated exam patient. Paid at
// the input rate, every time.
//
// It is byte-identical on every call (built once at module load, no dates or
// randomness in it), which is exactly what prompt caching wants. Cached reads
// cost about a tenth of the input rate.
//
// Caching is a PREFIX match, so the order matters: the unchanging part carries
// the breakpoint and goes first, and anything that varies per call — the owner's
// own rules, the A/B line — goes after it, where it cannot invalidate the cache.
function sysBlocks(stable, volatile) {
  const out = [{ type: "text", text: stable, cache_control: { type: "ephemeral" } }];
  const v = String(volatile || "").trim();
  if (v) out.push({ type: "text", text: v });
  return out;
}

const PHOTO_RULES = facts.photoRules("WhatsApp");

function xmlEscape(s) {
  return String(s == null ? "" : s).replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
}

function twiml(res, text) {
  res.setHeader("Content-Type", "text/xml");
  return res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response><Message>' + xmlEscape(text) + "</Message></Response>");
}

const FALLBACK_REPLY = facts.FALLBACK_REPLY;

// Twilio signature: base64(HMAC-SHA1(url + sorted(key+value...), authToken))
function twilioSignatureValid(req, authToken) {
  try {
    const sig = req.headers["x-twilio-signature"];
    if (!sig) return false;
    const proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0];
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
    const url = `${proto}://${host}${req.url}`;
    const params = req.body && typeof req.body === "object" ? req.body : {};
    const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
    const expected = crypto.createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch (e) {
    return false;
  }
}

// When a reply must raise the alarm whatever the model decided (7 Dec).
// A reaction: a symptom AND something used or done, said as what happened —
// "transplant tarvata vapu untunda?" is a question, not a reaction.
const REACTION = /(reaction|allerg|side ?effects?|dadurl|dadhurl|daddurl|pokkul|avirul|mantal|manta ga|manta(ga)? undi|vapu|vaapu|swell|burning|rash|bobbal|బొబ్బ|దద్దుర్|మంట|వాపు|ఎలర్జీ|అలర్జీ)/i;
const AFTER_USE = /(vadina|vaadina|vadaka|vaadaka|vadithe|vaadithe|use chesi|use chesina|apply|pettina|pettaka|tarvatha|tharuvatha|taruvata|tarvata|after|cream|tablet|medicine|mandu|mandulu|ointment|peel|laser|treatment|injection|sitting|వాడిన|వాడాక|తర్వాత|మందు)/i;
const ASKING = /\?|untunda|vastunda|avutunda|untaya|vastaya|will (it|there|i)|does it|is there|can it|ఉంటుందా|వస్తుందా/i;
// "Team ki alert chesanu" is a promise of a call. A plain "team ki cheptanu"
// is too, but only in a chat about something going wrong — the same words
// pass on an HR document or "6:30 ki vastanu" (three such in two weeks).
const TOLD_TEAM = /(alert chesanu|team ki (ippude |ventane |urgent ga )?alert|urgent ga (pampanu|cheppanu|cheptunnanu)|alerted (the|our) team)/i;
const TOLD_TEAM_SOFT = /(team ki (ippude |ventane )?(cheppanu|cheptunnanu|cheptanu|pampanu|pampistunnanu)|doctor garu? ki (pampanu|cheppanu|cheptunnanu)|(told|informed) (the|our) (team|doctor))/i;
const TROUBLE = /(emergency|hospital|serious|reaction|vapu|vaapu|mantalu|swelling|allerg|oopiri|breath)/i;
function urgentReason(patientText, reply) {
  const t = String(patientText || "");
  if (REACTION.test(t) && AFTER_USE.test(t) && !ASKING.test(t)) return "Treatment / medicine tarvata reaction: " + t.replace(/\s+/g, " ").slice(0, 120);
  const r = String(reply || "");
  if (TOLD_TEAM.test(r) || (TOLD_TEAM_SOFT.test(r) && TROUBLE.test(r))) return "Agent patient ki 'team ki alert chesanu' ani cheppindi — ventane call cheyandi";
  return "";
}

// A patient saying they have paid. On 7 Dec "Paid" and a screenshot were
// answered "team verify chestundi" and nobody on the team was told. The words
// are the patient's own, or the agent's reply naming a payment screenshot;
// "can I pay tomorrow?" and "fee entha?" are questions, not claims.
const PAID_SAID = /(?<!not |un)\bpaid\b|payment\s*(done|completed|chesanu|chesesanu|chesa\b|chesam|ayindi|ayipoyindi)|\b(pay|phone\s*pe|gpay|google\s*pay)\s*(chesanu|chesesanu|chesa\b|chesam)|(amount|money|dabbulu|advance)\s*(pampanu|pampinchanu|pampa\b|vesanu|vesa\b|kottanu)|పే చేశాను|పేమెంట్ చేశాను|డబ్బు(లు)? పంపాను/i;
const PAID_SEEN = /payment\s*(screenshot|receipt)|పేమెంట్ స్క్రీన్/i;
function paymentClaim(patientText, reply) {
  const t = String(patientText || "");
  if (PAID_SAID.test(t) && !/\?|\bpaid\s*(aa|na|ha|kada)\b|\b(not|ledu|leda)\b/i.test(t)) return true;
  return PAID_SEEN.test(String(reply || "")) && /\[📷|screenshot|paid|pay/i.test(t);
}

async function getHistory(cfg, key) {
  try {
    const r = await guard.kvCommand(cfg, ["GET", key]);
    return r.result ? JSON.parse(r.result) : [];
  } catch (e) {
    return [];
  }
}

async function saveHistory(cfg, key, hist) {
  try {
    await guard.kvCommand(cfg, ["SET", key, JSON.stringify(hist.slice(-MAX_TURNS)), "EX", String(HIST_TTL)]);
  } catch (e) {}
}

// Greetings, thanks, a tapped slot: turns with no medicine in them. They do
// not need the big model, and the patient notices the seconds.
const SIMPLE_TURN = /^(hi+|hello+|hai|hey|namaste|namaskaram|good (morning|evening|afternoon)|ok+|okay|sure|thanks?( you)?|thank u|dhanyavadalu|yes|no|ha|avunu|kaadu|ledu|👍|🙏|😊|❤️)[\s!.,🙏😊👍❤️]*$/i;
const SLOT_TAP = /^(ivala|repu|today|tomorrow|mon|tue|wed|thu|fri|sat)[a-z]*\s+\d{1,2}(:\d{2})?\s*(am|pm)$/i;
const isSimpleTurn = (t) => { const s = String(t || "").trim(); return s.length <= 40 && (SIMPLE_TURN.test(s) || SLOT_TAP.test(s)); };
const FAST_MODEL = () => process.env.AI_FAST_MODEL || "claude-sonnet-5";
// "Voice lo cheppandi" — somebody who would rather listen than read.
const VOICE_ASK = /(voice\s*(lo|note|message)|audio\s*(lo|message)|vinipinch|chadav(a)?len|chadavadam kashtam|kallu\s*(kanapad|sarigga)|record\s*chesi|వాయిస్|ఆడియో|వినిపించ)/i;

// "claude HTTP 400" on its own tells nobody what was wrong with the request.
// It also tells the team when the reason is an empty AI account.
const why = (resp) => notify.aiFailed(resp);

// One stumble on the way to the model is not an outage. On 29 Nov a single
// "fetch failed" turned a patient's "K Madam", in the middle of booking, into
// the fixed clinic card, and the proper answer went out half an hour later.
// A dropped connection or a busy/overloaded answer is tried once more after
// a moment; anything else (a refused request, an empty account) is not,
// because asking again would only get the same no.
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529]);
async function claudeFetch(init) {
  let resp;
  try { resp = await fetch("https://api.anthropic.com/v1/messages", init); }
  catch (e) { console.error("wa: model unreachable, trying once more —", e && e.message); }
  if (resp && !RETRY_STATUS.has(resp.status)) return resp;
  if (resp) console.error(`wa: model busy (${resp.status}), trying once more`);
  await new Promise((r) => setTimeout(r, Number(process.env.WA_AI_RETRY_MS || 1500)));
  return fetch("https://api.anthropic.com/v1/messages", init);
}

// A voice note nobody could transcribe, a sticker, a location pin: all of them
// land in the history as a turn with no words. The API refuses an empty text
// block outright — 400, no reply sent, and the patient is left waiting. So no
// half-turn and no blank message ever leaves this file.
const said = (s) => String(s == null ? "" : s).trim();
function turns(hist) {
  const messages = [];
  (hist || []).forEach((t) => {
    const u = said(t.u), a = said(t.a);
    if (!u || !a) return;
    messages.push({ role: "user", content: u });
    messages.push({ role: "assistant", content: a });
  });
  return messages;
}
const NO_WORDS = "[patient sent something with no words in it — greet them and ask what they need help with]";

// A reply that cannot be read used to become the fixed "team twaralo reply
// chestundi" card, with nothing in the logs: on 14 Nov a new patient's "Hi"
// got it, the sixth time in a fortnight outside an outage. The model thinks
// before it answers, and 2,000 tokens could run out before the JSON closed.
// Now there is more room, a reply that still cannot be read is asked for
// once more, and the reason is logged either way.
async function askClaude(hist, userMsg, profileName, extraCtx, sysExtra, opts) {
  const o = opts || {};
  const out = await askClaudeOnce(hist, userMsg, profileName, extraCtx, sysExtra, o);
  if (!out._unread || o.retried) { delete out._unread; return out; }
  console.error(`wa: model reply unreadable (${out._unread}) — asking again`);
  const again = await askClaudeOnce(hist, userMsg, profileName, extraCtx, sysExtra, Object.assign({}, o, { retried: true }));
  if (again._unread) console.error(`wa: model reply unreadable twice (${again._unread}) — fallback card sent`);
  delete again._unread;
  return again;
}
async function askClaudeOnce(hist, userMsg, profileName, extraCtx, sysExtra, opts) {
  const messages = turns(hist);
  messages.push({ role: "user", content: said((extraCtx || "") + (profileName ? `[patient name on WhatsApp: ${profileName}] ` : "") + said(userMsg)) || NO_WORDS });

  const resp = await claudeFetch({
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: (opts && opts.model) || process.env.AI_MODEL || "claude-opus-5",
      max_tokens: 6000,
      system: sysBlocks(CLINIC_FACTS, sysExtra),
      messages,
    }),
  });
  if (!resp.ok) throw new Error(`claude HTTP ${resp.status} ${await why(resp)}`);
  const data = await resp.json();
  // Whether the cached half was actually read. A silent invalidator — a date
  // that crept into the brief, a reordered block — turns the saving off without
  // breaking anything, so it would never be noticed. One line an hour says so.
  try {
    const u = data.usage || {};
    if (Math.random() < 0.02) console.log(`claude tokens: in ${u.input_tokens || 0} · cache read ${u.cache_read_input_tokens || 0} · cache write ${u.cache_creation_input_tokens || 0} · out ${u.output_tokens || 0}`);
  } catch (e) {}
  const text = ((data.content || []).find((b) => b.type === "text") || {}).text || "";
  try {
    const m = text.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(m ? m[0] : text);
    if (parsed && typeof parsed.reply === "string") return parsed;
  } catch (e) {}
  const saved = facts.salvageReply(text);
  if (saved) return { reply: saved, lead: null };
  return { reply: FALLBACK_REPLY, lead: null, _unread: `stop=${data.stop_reason || "?"} out=${(data.usage || {}).output_tokens || 0} text=${JSON.stringify(text.slice(0, 120))}` };
}

// Quick-menu buttons shown on the first reply of a conversation.
// Falls back to a plain text send if the interactive message is rejected.
async function sendCloudButtons(phoneNumberId, to, bodyText) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "button",
          body: { text: String(bodyText).slice(0, 1024) },
          action: { buttons: [
            { type: "reply", reply: { id: "book", title: "📅 Book Now" } },
            { type: "reply", reply: { id: "services", title: "💆 Services" } },
            { type: "reply", reply: { id: "skincheck", title: "📸 Skin Check" } },
          ] },
        },
      }),
    });
    if (!r.ok) {
      let d = ""; try { d = (await r.text()).slice(0, 200); } catch (e) {}
      console.error("wa: buttons send failed, falling back to text", r.status, d);
      return sendCloud(phoneNumberId, to, bodyText);
    }
    return true;
  } catch (e) {
    console.error("wa: buttons send error", e && e.message);
    return sendCloud(phoneNumberId, to, bodyText);
  }
}

// The treatment menu: ten rows a patient can tap, in three sections. A tap
// sends the row's title back, and the agent explains that treatment. Row
// descriptions carry the owner's "starts from" band when the policy allows.
const MENU = [
  { s: "Skin", t: "Acne & scars", d: "Pimples, marks, scars — peels, MNRF, CO2" },
  { s: "Skin", t: "Pigmentation", d: "Dark spots, melasma, tan — PICO, peels" },
  { s: "Skin", t: "Hydrafacial", d: "Instant glow, zero downtime, 45 min", p: /hydrafacial/i },
  { s: "Skin", t: "Laser hair removal", d: "Diode laser, safe for Indian skin", p: /^Laser hair reduction/ },
  { s: "Skin", t: "Skin diseases", d: "Eczema, psoriasis, vitiligo, fungal, warts" },
  { s: "Hair", t: "Hair fall / PRP", d: "PRP, GFC, mesotherapy — hair roots ki" },
  { s: "Hair", t: "Hair transplant", d: "FUE / DHI / Bio-FUE, natural hairline" },
  { s: "Anti-ageing", t: "Botox & fillers", d: "Lines, volume, jawline — MD dermatologist", p: /botox/i },
  { s: "Anti-ageing", t: "HIFU / skin tightening", d: "Non-surgical lift, single session", p: /hifu/i },
  { s: "Anti-ageing", t: "Weight loss", d: "Doctor-supervised, body contouring" },
];
// A first message that says nothing yet — shared with the "Hi" follow-up.
const GREET_ONLY = require("./_hinudge.js").GREET_ONLY;
const MENU_ASK = /^(💆 services|services|menu|treatments?|treatment list|price list|rates|list)\s*\??$/i;
async function sendCloudMenu(phoneNumberId, to, cfg) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to) return false;
  let bands = [], list = false;
  try { const p = await require("./_prices.js").load(cfg); if (p.mode === "bands") bands = p.bands; list = p.mode === "list"; } catch (e) {}
  const desc = (row) => {
    // Under the price list, only the rows that map cleanly onto it carry a
    // "from" figure (21 Nov); "Acne & scars" spans a ₹3,500 lip peel to a
    // ₹56,000 package, and a lowest number there would mislead.
    const from = list ? (row.p ? require("./_pricelist.js").fromFor(row.p) : 0)
      : ((bands.find((x) => new RegExp(x.name.split(/\s+/)[0], "i").test(row.t)) || {}).from || 0);
    return (from ? `₹${from.toLocaleString("en-IN")}+ · ` : "") + row.d;
  };
  const sections = [];
  for (const row of MENU) {
    let sec = sections.find((x) => x.title === row.s);
    if (!sec) { sec = { title: row.s, rows: [] }; sections.push(sec); }
    sec.rows.push({ id: "m" + (sec.rows.length + 1) + row.s.slice(0, 2), title: row.t.slice(0, 24), description: desc(row).slice(0, 72) });
  }
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "list",
          header: { type: "text", text: "DermaLuxe treatments" },
          body: { text: "Mana treatments 👇 okati tap cheyandi — details cheptam. Anni MD dermatologists supervision lo, USFDA machines tho." },
          footer: { text: "Exact plan & cost — doctor consultation lo" },
          action: { button: "🗂 Treatments", sections },
        },
      }),
    });
    if (r.ok) return true;
    let d = ""; try { d = (await r.text()).slice(0, 200); } catch (e) {}
    console.error("wa: menu send failed", r.status, d);
  } catch (e) { console.error("wa: menu send error", e && e.message); }
  return sendCloud(phoneNumberId, to, "Mana treatments:\n" + MENU.map((m) => "• " + m.t + " — " + m.d).join("\n") + "\n\nE concern gurinchi cheppamantaru?");
}

// Generic tap-to-select list message (careers roles etc.).
async function sendCloudList(phoneNumberId, to, bodyText, buttonLabel, sectionTitle, rows) {
  const token = process.env.WA_CLOUD_TOKEN;
  const items = (rows || []).map((r) => String(r || "").trim().slice(0, 24)).filter(Boolean).slice(0, 10);
  if (!token || !phoneNumberId || !to || !items.length) return sendCloud(phoneNumberId, to, bodyText);
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "list",
          body: { text: String(bodyText).slice(0, 1024) },
          action: {
            button: String(buttonLabel || "Select").slice(0, 20),
            sections: [{ title: String(sectionTitle || "Options").slice(0, 24), rows: items.map((t, i) => ({ id: `opt_${i}`, title: t })) }],
          },
        },
      }),
    });
    if (!r.ok) {
      let d = ""; try { d = (await r.text()).slice(0, 200); } catch (e) {}
      console.error("wa: list send failed, falling back to text", r.status, d);
      return sendCloud(phoneNumberId, to, bodyText + "\n\n" + items.map((t) => "• " + t).join("\n"));
    }
    return true;
  } catch (e) {
    console.error("wa: list send error", e && e.message);
    return sendCloud(phoneNumberId, to, bodyText);
  }
}

// Tappable command list after admin "help" (row titles ARE the commands).
async function sendAdminMenu(phoneNumberId, to, rows) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to || !rows || !rows.length) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "list",
          body: { text: "👇 Tap chesi run cheyandi:" },
          action: {
            button: "📋 Commands",
            sections: [{
              title: "DermaLuxe Admin",
              rows: rows.slice(0, 10).map((cmd, i) => ({ id: `cmd_${i}`, title: String(cmd).slice(0, 24) })),
            }],
          },
        },
      }),
    });
    if (!r.ok) console.error("wa: admin menu failed", r.status);
    return r.ok;
  } catch (e) {
    console.error("wa: admin menu error", e && e.message);
    return false;
  }
}

// Dynamic per-reply buttons chosen by the AI (booking choices, yes/no...).
// Falls back to a plain text send if the interactive message is rejected.
async function sendCloudDynButtons(phoneNumberId, to, bodyText, titles) {
  const token = process.env.WA_CLOUD_TOKEN;
  const btns = Array.from(new Set((titles || []).map((s) => String(s || "").trim().slice(0, 20)).filter(Boolean))).slice(0, 3);
  if (!token || !phoneNumberId || !to || !btns.length) return sendCloud(phoneNumberId, to, bodyText);
  try {
    let body = String(bodyText);
    if (body.length > 1000) {
      // interactive bodies cap at 1024 — send the long text first, buttons after
      await sendCloud(phoneNumberId, to, body);
      body = "👇";
    }
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "button",
          body: { text: body.slice(0, 1024) },
          action: { buttons: btns.map((t, i) => ({ type: "reply", reply: { id: `dyn_${i}`, title: t } })) },
        },
      }),
    });
    if (!r.ok) {
      let d = ""; try { d = (await r.text()).slice(0, 200); } catch (e) {}
      console.error("wa: dyn buttons failed, falling back to text", r.status, d);
      return body === "👇" ? true : sendCloud(phoneNumberId, to, bodyText);
    }
    return true;
  } catch (e) {
    console.error("wa: dyn buttons error", e && e.message);
    return sendCloud(phoneNumberId, to, bodyText);
  }
}

// Tappable confirm buttons after admin caption previews (ok/change/cancel).
async function sendAdminConfirm(phoneNumberId, to) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "button",
          body: { text: "👇 Decide cheyandi:" },
          action: { buttons: [
            { type: "reply", reply: { id: "adm_ok", title: "✅ Post cheyyi" } },
            { type: "reply", reply: { id: "adm_change", title: "✏️ Marchali" } },
            { type: "reply", reply: { id: "adm_cancel", title: "❌ Cancel" } },
          ] },
        },
      }),
    });
    if (!r.ok) console.error("wa: admin confirm buttons failed", r.status);
    return r.ok;
  } catch (e) {
    console.error("wa: admin confirm buttons error", e && e.message);
    return false;
  }
}

// Live map pin of the clinic (sent alongside the text when patients ask where we are).
async function sendCloudLocation(phoneNumberId, to) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "location",
        location: {
          latitude: 16.7107, longitude: 81.0952,
          name: "DermaLuxe by Medicare Skin And Hair Clinic",
          address: "Rama Mahal, R.R. Peta, Kasturi Vari Street, Opp. Happy Mobiles, Eluru 534002",
        },
      }),
    });
    if (!r.ok) console.error("wa: location send failed", r.status);
    return r.ok;
  } catch (e) {
    console.error("wa: location send error", e && e.message);
    return false;
  }
}

const LOCATION_ASK = /(address|location|direction|reach|route|map|ekkad|yekkad|dhari|dari|chirunama|అడ్రస|చిరునామా|ఎక్కడ|లొకేషన|దారి|మ్యాప)/i;

// The shared clock lives in _facts.js — every agent gets the same one.
const nowIstCtx = facts.nowIstCtx;

// TODAY / TOMORROW beside the patient's own appointment. A slot booked
// yesterday as "repu 11:00 AM" was, on 27 Nov, still called "repu" in the
// morning it fell on — the model copied yesterday's word from the chat.
function dayWord(ms) {
  const day = (t) => Math.floor((t + 330 * 60000) / 86400000);
  const d = day(ms) - day(Date.now());
  const w = d === 0 ? "TODAY (ivala)" : d === 1 ? "TOMORROW (repu)" : "";
  return w ? ` — that is ${w}; older messages may call it by another day word, use this one` : "";
}
function apptFmtIst(ms) {
  const d = new Date(ms + 330 * 60000);
  const mo = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  let h = d.getUTCHours();
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${mo} ${d.getUTCDate()}, ${h}:${mi} ${ap}`;
}

// "Dec 4, 10–11 AM": the one-hour slot a time falls in (owner's slots, 3 Dec).
function slotWin(ms) {
  const d = new Date(ms + 330 * 60000);
  const mo = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const h = d.getUTCHours(), lab = (x) => (x % 12 || 12), mer = (x) => (x >= 12 ? "PM" : "AM");
  const win = mer(h) === mer(h + 1) ? `${lab(h)}–${lab(h + 1)} ${mer(h + 1)}` : `${lab(h)} ${mer(h)}–${lab(h + 1)} ${mer(h + 1)}`;
  return `${mo} ${d.getUTCDate()}, ${win}`;
}

// The first of today's one-hour slots still an hour or more away, or "". Of
// the agent's slots in the month to 11 Dec, those for the same day were kept
// about twice as often as next-day ones, and half of the daytime bookings had
// gone to a later day although today still had room.
function soonestToday(now, count, per, off) {
  const day = new Date(now + 330 * 60000);
  if (day.getUTCDay() === 0) return "";                           // Sunday
  const t0 = Date.parse(day.toISOString().slice(0, 10) + "T00:00:00+05:30");
  for (const h of [10, 11, 12, 13, 17, 18, 19, 20]) {
    const at = t0 + h * 3600000;
    if (at < now + 3600000 || (count[slotWin(at)] || 0) >= per) continue;
    if ((off || []).some((x) => at >= x.from && at < x.to)) continue;
    return slotWin(at).split(", ")[1];
  }
  return "";
}

// Appointment context (one KV read): the patient's own upcoming booking (so
// the agent can answer/cancel/reschedule it) + times already at capacity
// (APPT_PER_SLOT, default 2) listed as FULL so it never double-books.
async function apptCtx(cfg, digits, said) {
  if (!cfg) return "";
  try {
    const r = await guard.kvCommand(cfg, ["LRANGE", "appt:q", "0", "199"]);
    const per = Number(process.env.APPT_PER_SLOT || 4);
    const now = Date.now(), count = {};
    let mine = 0;
    for (const s of (r.result || [])) {
      try {
        const a = JSON.parse(s);
        if (!a.at) continue;
        if (a.ph === digits && a.at > now - 3600000) mine = a.at;
        if (a.at < now || a.at - now > 7 * 86400000) continue;
        // Counted by the one-hour slot the booking falls in (3 Dec: the
        // patient picks a slot, not a minute), so "10–11 AM" is full when it
        // holds APPT_PER_SLOT bookings, whatever minute each was written at.
        const key = slotWin(a.at);
        count[key] = (count[key] || 0) + 1;
      } catch (e) {}
    }
    const full = Object.keys(count).filter((k) => count[k] >= per);

    // Doctor leave / blocked windows the team declared — never offer these.
    let blocked = "";
    const off = [];
    try {
      const b = await guard.kvCommand(cfg, ["LRANGE", "blk:q", "0", "49"]);
      const win = [];
      for (const s of (b.result || [])) {
        try {
          const x = JSON.parse(s);
          if (!x.from || !x.to || x.to < now) continue;
          if (x.from - now > 30 * 86400000) continue;
          win.push(`${apptFmtIst(x.from)} - ${apptFmtIst(x.to)}${x.note ? " (" + x.note + ")" : ""}`);
        } catch (e) {}
      }
      for (const s of (b.result || [])) { try { const x = JSON.parse(s); if (x.from && x.to) off.push(x); } catch (e) {} }
      if (win.length) blocked = `[CLOSED / doctor leave — NEVER offer or accept these times, suggest the next free day instead: ${win.join(" · ")}] `;
    } catch (e) {}

    // How far they are: the town in this message, else the one already known.
    // On 11 Dec a patient who had just said "Nandyal" was offered a slot ninety
    // minutes away.
    let km = null;
    if (!mine) {
      try {
        const qualify = require("./_qualify.js");
        const here = qualify.placeIn(said);
        km = here ? here.km : ((await qualify.read(cfg, digits).catch(() => null)) || {}).km;
      } catch (e) {}
    }
    const far = km != null && km > 80;
    const soon = mine || far ? "" : soonestToday(now, count, per, off);
    return (far ? `[This patient is about ${km} km away: do not push today. Ask which day suits their trip and offer slots from tomorrow on, unless they themselves say they can come today.] ` : "")
      + (soon ? `[TODAY HAS A FREE SLOT: Ivala ${soon}. Only for someone who can reach Eluru today (about 80 km): if they have named a place farther away, ignore this and ask which day suits them. Otherwise, when this reply offers slots or asks when they can come, say this one first in one short line ("Ivala ${soon} free undi andi") before the usual slot line, and put it first in "slots". If they want another day, take it at once and do not bring up today again.] ` : "")
      + (mine ? `[This patient's upcoming appointment: ${apptFmtIst(mine)}${dayWord(mine)}] ` : "")
      // "FULL slots: Wed 6:30 PM" alone was read, on 18 Nov, as this
      // patient's own appointment. Whose slots they are is said outright.
      + (full.length ? `[FULL slots — already filled by OTHER patients, never offer these, and they are NOT this patient's appointment: ${full.join(", ")}] ` : "")
      + (!mine ? "[This patient has NO appointment booked.] " : "")
      + blocked;
  } catch (e) { return ""; }
}

// What the clinic's own booking messages told this patient in the last two
// days. They go out from the desk's screen, not through the agent, so on 10 Dec
// it was asked "appointment cancel ani msg chesaru?" and guessed a mistake.
async function deskSaid(cfg, digits) {
  try {
    const th = await require("./_inbox.js").thread(cfg, digits);
    const m = (th.msgs || []).filter((x) => x.via === "desk" && Date.now() - Number(x.ts) < 2 * 86400000).slice(-2);
    if (!m.length) return "";
    return `[OUR CLINIC ALREADY SENT THIS PATIENT: ${m.map((x) => `"${String(x.text).replace(/\s+/g, " ").slice(0, 200)}" (${apptFmtIst(Number(x.ts))})`).join(" then ")}. If they ask about it, go by it — never call it a mistake or guess why; the team can confirm on a call.] `;
  } catch (e) { return ""; }
}

// Patient cancelled → drop queued reminders + tell the team so a human can
// follow up (a win-back call beats a silent empty chair).
// ✅ Vastanu tap (day-before appointment_confirm template) → flag the
// upcoming appointment confirmed: digest shows ✅, 9 AM reminder is skipped.
// askedOnly: plain "yes"/"confirm" only count when the confirm template went
// out (c1) — a bare "yes" mid-chat must not be misread as a confirmation.
async function confirmAppt(cfg, phone, askedOnly) {
  try {
    const q = await guard.kvCommand(cfg, ["LRANGE", "appt:q", "0", "199"]);
    for (const s of (q.result || [])) {
      let a; try { a = JSON.parse(s); } catch (e) { continue; }
      if (!a || a.ph !== phone || !a.at || a.at < Date.now() - 3600000) continue;
      if (askedOnly && !a.c1) continue;
      if (!a.cf) {
        a.cf = true; a.cfAt = Date.now();
        await guard.kvCommand(cfg, ["LREM", "appt:q", "1", s]).catch(() => {});
        await guard.kvCommand(cfg, ["LPUSH", "appt:q", JSON.stringify(a)]).catch(() => {});
      }
      return a;
    }
  } catch (e) {}
  return null;
}

// Post-visit rating tap (visit_rating template, day 2). Stores it in rv:log,
// thanks the patient, sends 4-5 stars to the Google review link when
// REVIEW_LINK is set (referral nudge otherwise) and pages the team on <=3
// for a same-day recovery call.
async function recordRating(cfg, phone, rating, askRaw, profileName) {
  let ask = {}; try { ask = JSON.parse(askRaw) || {}; } catch (e) {}
  const name = String(ask.name || profileName || "").split(" ")[0];
  await guard.kvCommand(cfg, ["DEL", `rv:ask:${phone}`]).catch(() => {});
  await guard.kvCommand(cfg, ["LPUSH", "rv:log", JSON.stringify({ ph: phone, name, rating, concern: ask.concern || "", ts: Date.now() })]).catch(() => {});
  await guard.kvCommand(cfg, ["LTRIM", "rv:log", "0", "499"]).catch(() => {});
  if (rating >= 4) {
    // This used to answer a four- or five-star rating with the Google
    // write-review link, and, when there was no link, with "recommend us to
    // your friends". Both are gone. NMC 3.2 Explanation V: "An RMP shall not
    // request or share patient testimonials, recommendations, endorsements or
    // reviews for professional promotion." A patient who has just given five
    // stars is the moment the ask works, which is the moment the clause is
    // aimed at. Thanking them and leaving the door open is not an ask.
    return `${rating === 5 ? "\u{1F31F}" : "\u{1F60A}"} Thank you ${name}! Mee ${rating}⭐ maaku chala important 💖\n\n` +
      "Inka emaina doubts unte ikkade adagandi 😊";
  }
  const team = Array.from(new Set(
    String(process.env.LEAD_NOTIFY_PHONES || "9989325777,9949134666").split(",")
      .concat(guard.ownerPhones())
      .map((x) => x.replace(/\D/g, "").slice(-10)).filter((x) => x.length === 10)));
  try {
    const push = require("./_push.js");
    if (push.enabled()) await push.notifyCap(cfg, "reviews.view", {
      title: `⚠️ ${rating}★ rating — ${name || "Patient"}`,
      body: `${ask.concern || "Feedback"} · ${phone || ""} — ivala call cheyandi`.slice(0, 160),
      tab: "reviews", urgent: true, data: { kind: "rating", phone: phone || "" },
    });
  } catch (e) { console.error("push: rating", e && e.message); }
  for (const to of team) {
    await notify.teamSend(cfg, to, `⚠️ *Low rating — ${rating}⭐*\n\n👤 ${name || "Patient"} (${phone})\n🩺 ${ask.concern || "-"}\n\nIvala call chesi issue teluskondi — service recovery 🙏`).catch(() => {});
  }
  return `Sorry ${name} 🙏 mee experience meeru expect chesinatlu lekapoyinanduku. Mee feedback maaku chala important.\n\nMana team ivala meeku call chesi matladutharu. Emi problem ayindo ikkada kuda cheppochu — ventane fix chestam 💛`;
}

async function cancelAppt(cfg, phone, name) {
  if (!cfg) return;
  let hadAt = 0;
  try {
    const q = await guard.kvCommand(cfg, ["LRANGE", "appt:q", "0", "199"]);
    for (const s of (q.result || [])) {
      try {
        const a = JSON.parse(s);
        if (a.ph === phone) { hadAt = a.at; await guard.kvCommand(cfg, ["LREM", "appt:q", "1", s]); }
      } catch (e) {}
    }
  } catch (e) {}
  if (!hadAt) return;
  const team = String(process.env.LEAD_NOTIFY_PHONES || "9989325777,9949134666")
    .split(",").map((s) => s.replace(/\D/g, "").slice(-10)).filter((s) => s.length === 10);
  for (const to of team) {
    await notify.teamSend(cfg, to, `❌ *Appointment cancelled* — ${name || "patient"} (${phone})\nWas: ${apptFmtIst(hadAt)}\nCall chesi reason adigi, malli book cheyagalara 📞`).catch(() => {});
  }
}

// Tap-to-select appointment slots (interactive list, up to 10 rows).
// Falls back to a plain text send if the list message is rejected.
async function sendCloudSlotList(phoneNumberId, to, bodyText, slots) {
  const token = process.env.WA_CLOUD_TOKEN;
  const rows = Array.from(new Set((slots || []).map((s) => String(s || "").trim().slice(0, 24)).filter(Boolean))).slice(0, 10);
  if (!token || !phoneNumberId || !to || !rows.length) return sendCloud(phoneNumberId, to, bodyText);
  try {
    let body = String(bodyText);
    let sentTextFirst = false;
    if (body.length > 1000) {
      await sendCloud(phoneNumberId, to, body);
      body = "🗓 Time select cheyandi:";
      sentTextFirst = true;
    }
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "interactive",
        interactive: {
          type: "list",
          body: { text: body.slice(0, 1024) },
          action: {
            button: "🗓 Slot select",
            sections: [{ title: "Available times", rows: rows.map((t, i) => ({ id: `slot_${i}`, title: t })) }],
          },
        },
      }),
    });
    if (!r.ok) {
      let d = ""; try { d = (await r.text()).slice(0, 200); } catch (e) {}
      console.error("wa: slot list failed, falling back to text", r.status, d);
      return sentTextFirst ? true : sendCloud(phoneNumberId, to, bodyText);
    }
    return true;
  } catch (e) {
    console.error("wa: slot list error", e && e.message);
    return sendCloud(phoneNumberId, to, bodyText);
  }
}

// Long-term patient memory (180 days): name + last concern, so returning
// patients are greeted personally even after the 24h chat history expires.
const PROFILE_TTL = 15552000;
async function getProfile(cfg, digits) {
  if (!cfg || !digits) return null;
  try {
    const r = await guard.kvCommand(cfg, ["GET", `wa:p:${digits}`]);
    return r.result ? JSON.parse(r.result) : null;
  } catch (e) { return null; }
}
async function saveProfile(cfg, digits, name, concern) {
  if (!cfg || !digits || !name) return;
  try {
    await guard.kvCommand(cfg, ["SET", `wa:p:${digits}`,
      JSON.stringify({ name, concern: String(concern || "").slice(0, 120), ts: Date.now() }),
      "EX", String(PROFILE_TTL)]);
  } catch (e) {}
}

// Download WhatsApp media (photo/voice) bytes via the Graph API.
// Returns {base64, mime} | {tooBig:true} | null.
async function fetchMedia(mediaId) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !mediaId) return null;
  try {
    const metaResp = await fetch(`https://graph.facebook.com/v21.0/${mediaId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!metaResp.ok) { console.error("wa: media meta failed", metaResp.status); return null; }
    const meta = await metaResp.json();
    if (!meta.url) return null;
    if (Number(meta.file_size || 0) > 4500000) return { tooBig: true };
    const binResp = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
    if (!binResp.ok) { console.error("wa: media download failed", binResp.status); return null; }
    const buf = Buffer.from(await binResp.arrayBuffer());
    return { base64: buf.toString("base64"), mime: String(meta.mime_type || "").split(";")[0].trim() };
  } catch (e) {
    console.error("wa: media fetch error", e && e.message);
    return null;
  }
}

// Voice note → text via Gemini (free tier handles Telugu/Tenglish/English well).


// Send a picture by public URL (gallery before/after shots live in KV and are
// served by api/media.js). Failure is silent — the text reply already went.
const CATALOG_URL = "https://www.dermaluxe.ai/assets/academy/DermaLuxe-Academy-Course-Catalog.pdf";
const acadDocs = require("./_docs.js");   // batch dates/seats, written down once
const ACADEMY_ASK = /(academy|acadamy|course|cours|training|trainin|cosmetolog|therapist course|nerchuko|nerpist|nerputar|శిక్షణ|కోర్సు|అకాడమీ)/i;
async function sendCloudDocument(phoneNumberId, to, url, filename, caption) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to || !url) return false;
  try {
    const document = { link: url };
    if (filename) document.filename = String(filename).slice(0, 120);
    if (caption) document.caption = String(caption).slice(0, 900);
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "document", document }),
    });
    if (!r.ok) {
      let d = ""; try { d = (await r.text()).slice(0, 200); } catch (e) {}
      console.error("wa: document send failed", r.status, d);
      return false;
    }
    return true;
  } catch (e) { console.error("wa: document send error", e && e.message); return false; }
}
// Academy conversation → live seat status for the sales playbook (owner sets via "academy booked N").
async function academyCtx(cfg, hist, text) {
  try {
    const inConvo = ACADEMY_ASK.test(String(text || "")) || (hist || []).slice(-4).some((t) => ACADEMY_ASK.test(String(t.u || "")) || /academy/i.test(String(t.a || "")));
    if (!inConvo || !cfg) return "";
    if (acadDocs.BATCH.closed()) return "[ACADEMY: the launch offer has ENDED and that batch has already started. Quote NO fee, offer, batch date or seat count and ask for no payment. Say the academy team will call with the next batch date and fee, and ask a convenient time.] ";
    const seats = acadDocs.BATCH.seats;
    const booked = await require("./_seats.js").booked(cfg), left = seats - booked;
    const days = Math.max(0, Math.ceil((acadDocs.BATCH.offerEndMs - Date.now()) / 86400000));
    return `[ACADEMY SEATS STATUS: booked ${booked}/${seats}, seats left ${left}; launch offer ends ${acadDocs.BATCH.offerEnd} (${days} days left); batch starts ${acadDocs.BATCH.start}] `;
  } catch (e) { return ""; }
}
// Material parked by cron-academy while the 24-hour window was shut: the moment
// the student writes to us, deliver it.
async function flushPendingMaterial(cfg, cloud) {
  if (!cfg) return false;
  const digits = String(cloud.to || "").replace(/\D/g, "").slice(-10);
  if (digits.length !== 10) return false;
  try {
    const idr = await guard.kvCommand(cfg, ["GET", `acad:ph:${digits}`]);
    const id = idr && idr.result ? String(idr.result) : "";
    if (!id) return false;
    const pr = await guard.kvCommand(cfg, ["GET", `acad:pending:${id}`]);
    if (!pr || !pr.result) return false;
    let pend; try { pend = JSON.parse(pr.result); } catch (e) { return false; }
    await guard.kvCommand(cfg, ["DEL", `acad:pending:${id}`]).catch(() => {});
    const secret = process.env.STAFF_SECRET || process.env.ADMIN_KEY || process.env.WA_WEBHOOK_TOKEN || "";
    const tok = `${id}.${require("crypto").createHmac("sha256", secret).update("acad:" + id).digest("hex").slice(0, 24)}`;
    for (const t of (pend.tracks || ["skin"])) {
      const url = `https://www.dermaluxe.ai/api/material?t=${encodeURIComponent(tok)}&track=${t}&day=${pend.day}`;
      await sendCloudDocument(cloud.phoneNumberId, cloud.to, url,
        `DermaLuxe-${t === "skin" ? "Skin" : "Hair"}-Day-${String(pend.day).padStart(2, "0")}.pdf`,
        `📄 Day ${pend.day} study material — ${t === "skin" ? "Skin Care" : "Hair Care"}.\n🔒 Mee personal link, share cheyakandi.`);
    }
    return true;
  } catch (e) { console.error("wa: pending material", e && e.message); return false; }
}

// Academy enquiry → send the course catalog PDF once per number per 30 days.
async function maybeSendCatalog(cfg, cloud, out, text) {
  const wants = out.send_catalog === true || ACADEMY_ASK.test(String(text || "")) || /^academy/i.test(String((out.lead && out.lead.concern) || ""));
  if (!wants || acadDocs.BATCH.closed()) return false;          // the catalog prints the ended offer
  const digits = String(cloud.to || "").replace(/\D/g, "").slice(-10);
  if (cfg && digits) {
    try {
      const nx = await guard.kvCommand(cfg, ["SET", `acad:pdf:${digits}`, "1", "NX", "EX", "2592000"]);
      if (!nx || !nx.result) return false;
    } catch (e) {}
  }
  const ok = await sendCloudDocument(cloud.phoneNumberId, cloud.to, CATALOG_URL, "DermaLuxe-Academy-Course-Catalog.pdf",
    `📄 DermaLuxe Academy — Course Catalog\nSkin Care · Hair Care · Skin + Hair · Fees & launch offer (till ${acadDocs.BATCH.offerEnd}) · Batch ${acadDocs.BATCH.no}: ${acadDocs.BATCH.start} · Only ${acadDocs.BATCH.seats} seats\n\nSeat reserve cheyalante *ACADEMY* ani reply cheyandi 😊`);
  if (!ok && cfg && digits) await guard.kvCommand(cfg, ["DEL", `acad:pdf:${digits}`]).catch(() => {});
  return ok;
}
async function sendCloudImage(phoneNumberId, to, url, caption) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to || !url) return false;
  try {
    const image = { link: url };
    if (caption) image.caption = String(caption).slice(0, 900);
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "image", image }),
    });
    if (!r.ok) {
      let d = ""; try { d = (await r.text()).slice(0, 200); } catch (e) {}
      console.error("wa: image send failed", r.status, d);
      return false;
    }
    return true;
  } catch (e) {
    console.error("wa: image send error", e && e.message);
    return false;
  }
}

// Before/after gallery: admins file shots under a tag ("hair transplant",
// "pigmentation"); a patient asking for proof gets the closest-matching set.
async function galleryFor(cfg, want) {
  if (!cfg || !want) return [];
  const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const asked = norm(want);
  if (!asked) return [];
  const askWords = asked.split(" ").filter((w) => w.length > 2);
  try {
    const tagsR = await guard.kvCommand(cfg, ["SMEMBERS", "gal:_tags"]);
    const tags = tagsR.result || [];
    if (!tags.length) return [];
    let best = "";
    for (const t of tags) {
      const nt = norm(t);
      if (nt === asked) { best = t; break; }
      const hit = nt.indexOf(asked) !== -1 || asked.indexOf(nt) !== -1
        || askWords.some((w) => nt.indexOf(w) !== -1);
      if (hit && !best) best = t;
    }
    if (!best) return [];
    const r = await guard.kvCommand(cfg, ["LRANGE", `gal:${best}`, "0", "1"]);
    return (r.result || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } })
      .filter((it) => it && it.imgId);
  } catch (e) { return []; }
}

// Upload the MP3 to WhatsApp media, then send it as an audio message.
async function sendCloudVoice(phoneNumberId, to, mp3) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to || !mp3 || !mp3.length) return false;
  try {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", "audio/mpeg");
    form.append("file", new Blob([mp3], { type: "audio/mpeg" }), "reply.mp3");
    const up = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/media`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form,
    });
    if (!up.ok) {
      let d = ""; try { d = (await up.text()).slice(0, 200); } catch (e) {}
      console.error("wa: voice upload failed", up.status, d);
      return false;
    }
    const meta = await up.json();
    if (!meta.id) return false;
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "audio", audio: { id: meta.id } }),
    });
    if (!r.ok) console.error("wa: voice send failed", r.status);
    return r.ok;
  } catch (e) {
    console.error("wa: voice send error", e && e.message);
    return false;
  }
}

// TTS fallback text: drop URLs/emojis/markdown so the fallback script is speakable.


// Claude vision — quick skin/hair pre-assessment of a WhatsApp photo.
async function askClaudeVision(hist, media, caption, profileName, extraCtx, sysExtra) {
  const mime = ["image/jpeg", "image/png", "image/webp", "image/gif"].indexOf(media.mime) !== -1 ? media.mime : "image/jpeg";
  const messages = turns(hist);
  messages.push({
    role: "user",
    content: [
      { type: "image", source: { type: "base64", media_type: mime, data: media.base64 } },
      { type: "text", text: said((extraCtx || "") + (profileName ? `[patient name on WhatsApp: ${profileName}] ` : "") + said(caption)) || "Photo pampanu — analysis cheyandi." },
    ],
  });
  const resp = await claudeFetch({
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.AI_MODEL || "claude-opus-5",
      max_tokens: 6000,
      // PHOTO_RULES is constant too, so it joins the cached half; the owner's
      // rules stay after the breakpoint.
      system: sysBlocks(CLINIC_FACTS + "\n\n" + PHOTO_RULES, sysExtra),
      messages,
    }),
  });
  if (!resp.ok) throw new Error(`claude vision HTTP ${resp.status} ${await why(resp)}`);
  const data = await resp.json();
  const text = ((data.content || []).find((b) => b.type === "text") || {}).text || "";
  try {
    const m = text.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(m ? m[0] : text);
    if (parsed && typeof parsed.reply === "string") return parsed;
  } catch (e) {}
  return { reply: facts.salvageReply(text) || FALLBACK_REPLY, lead: null };
}

async function storeLead(cfg, leadInfo, phone, lastMsg) {
  const lead = {
    ts: Date.now(),
    type: "whatsapp",
    name: String(leadInfo.name || "").slice(0, 80).trim(),
    phone,
    age: "",
    gender: "",
    concern: String(leadInfo.concern || "").slice(0, 120),
    message: String(lastMsg || "").slice(0, 400),
    mode: String(leadInfo.mode || "").slice(0, 40),
    date: String(leadInfo.date || "").slice(0, 20),
    slot: String(leadInfo.slot || "").slice(0, 60),
    skin_score: null, hair_score: null, skin_age: null, skin_type: "",
    treatments: [],
    page: "whatsapp-agent",
    heat: ["hot", "warm", "cold"].indexOf(String(leadInfo.heat || "").toLowerCase()) !== -1 ? String(leadInfo.heat).toLowerCase() : "",
    lang: leadInfo.lang === "hi" ? "hi" : "",   // the desk hands Hindi chats to somebody who speaks it
    call_prep: String(leadInfo.call_prep || "").slice(0, 220),
  };
  // A slot picked before a name is still a booking: the desk sees it, the
  // team is alerted, the reminder goes out. The name shown is only a label
  // for the desk — it is never remembered as the patient's name, and the
  // reminders greet them without one.
  const unnamed = !lead.name;
  if (unnamed) {
    if (!leadInfo.slot_ts && !lead.date && !lead.slot) return;
    lead.name = leadInfo.profile ? `${String(leadInfo.profile).slice(0, 40)} (WhatsApp peru)` : "(peru cheppaledu)";
  }
  // Amma + koothuru in one slot: the others ride on the same booking.
  const family = (Array.isArray(leadInfo.family) ? leadInfo.family : []).map((f) => ({ name: String((f && f.name) || "").slice(0, 40).trim(), concern: String((f && f.concern) || "").slice(0, 60).trim() })).filter((f) => f.name).slice(0, 4);
  if (family.length) lead.concern = (lead.concern + " + " + family.map((f) => `${f.name}${f.concern ? " (" + f.concern + ")" : ""}`).join(", ")).slice(0, 160);
  lead.src_id = phone;
  Object.assign(lead, qualify.stamp(await qualify.read(cfg, phone)));   // grade, score, km, why — for the desk
  if (!unnamed) await saveProfile(cfg, phone, lead.name, lead.concern); // long-term greeting memory
  // One lead per patient per 6h conversation window — as the chat progresses,
  // the earlier row is replaced by this enriched one (and keeps the desk's
  // status and notes).
  if (cfg) {
    const ar = await guard.kvCommand(cfg, ["GET", `ad:ref:${phone}`]).catch(() => ({}));
    let ref = null; try { ref = ar && ar.result ? JSON.parse(ar.result) : null; } catch (e) {}
    if (ref && ref.ad) {
      lead.ad_id = ref.ad; if (ref.headline) lead.ad_headline = ref.headline; if (ref.src) lead.ad_src = ref.src;
      if (ref.body) lead.ad_body = ref.body; if (ref.url) lead.ad_url = ref.url; if (ref.thumb) lead.ad_thumb = ref.thumb;
    }
  }
  const sync = await clinic.forwardLead(cfg, lead);
  if (sync.attempted) lead.synced = sync.synced;
  // The quiet chat row (_chatlead, "low") goes when the agent writes the real
  // lead, however old it is, so the person is on the list once.
  await leadstore.saveLead(cfg, lead, (l) => (l.src_id || l.phone) === phone && l.type === lead.type && (lead.ts - l.ts < 21600000 || !!l.low), 300);
  if (cfg) await guard.kvCommand(cfg, ["SET", `chatlead:${phone}`, "1", "EX", String(30 * 86400)]).catch(() => {});
  // Confirmed slot with a machine-readable time → appointment-reminder queue.
  // cron-digest (9AM IST) sends the same-day template reminder, cron-post the
  // ~2h-before nudge. Latest booking per patient wins (reschedules replace).
  let bookedNow = 0;
  try {
    const m = String(leadInfo.slot_ts || "").match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (cfg && m) {
      const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 330 * 60000; // IST wall time → epoch
      if (at > Date.now() - 600000 && at - Date.now() < 60 * 86400000) {
        const q = await guard.kvCommand(cfg, ["LRANGE", "appt:q", "0", "199"]);
        let hadSame = false;
        for (const s of (q.result || [])) {
          try {
            const prev = JSON.parse(s);
            if (prev.ph === phone) {
              // Same slot re-confirmed mid-chat → keep the existing item so
              // its r9/r2 reminder flags survive; changed slot → replace.
              if (prev.at === at) { hadSame = true; continue; }
              // A slot already in the past stays: since 9 Nov it waits on the
              // day's list for the desk to say whether the person came, and a
              // rebooking must not erase that record (the no-show would never
              // be written anywhere).
              if (Number(prev.at) < Date.now()) continue;
              await guard.kvCommand(cfg, ["LREM", "appt:q", "1", s]);
            }
          } catch (e) {}
        }
        if (!hadSame) {
          await guard.kvCommand(cfg, ["LPUSH", "appt:q", JSON.stringify(Object.assign({
            ph: phone, name: unnamed ? "" : lead.name.split(" ")[0], at, concern: lead.concern.slice(0, 60),
            ts: Date.now(), by: "AI agent",
            label: unnamed ? lead.name : undefined,   // the desk's label; reminders still greet without it
          }, family.length ? { pax: family.length + 1, with: family.map((f) => f.name).join(", ") } : {}))]);
          bookedNow = at; // advance ask only on a NEW/changed slot
          // The agent tells the patient "mana team call chesi confirm
          // chestundi" — and in the opening week it held 14 slots of which
          // one got that call (plan, 9 Nov). The desk's phones are told the
          // moment the slot is held, so the call happens inside 30 minutes.
          try {
            const push = require("./_push.js");
            if (push.enabled()) await push.notifyCap(cfg, "appts.edit", {
              title: `☎️ Confirm call — ${unnamed ? lead.name : lead.name.split(" ")[0]} · ${apptFmtIst(at)}`.slice(0, 120),
              body: "Agent slot hold chesindi. 30 nimishallo call chesi confirm cheyandi.",
              tab: "appts", urgent: true, data: { kind: "confirm", ph: phone, at },
            });
          } catch (e) { console.error("push: confirm call", e && e.message); }
        }
      }
    }
  } catch (e) {}
  // A name given after the slot was held. On 30 Nov "Chandra sekhar" came a
  // message after "Dec 2, 4:00 PM" and the desk's list still read "DJ POORNA
  // (WhatsApp peru)". The upcoming slot with no name takes it (no LSET in our
  // store, so the row is replaced; its reminder flags go with it).
  if (cfg && !unnamed && !bookedNow) {
    try {
      const q = await guard.kvCommand(cfg, ["LRANGE", "appt:q", "0", "199"]);
      for (const s of ((q && q.result) || [])) {
        let a = null; try { a = JSON.parse(s); } catch (e) {}
        if (!a || a.ph !== phone || a.name || !(Number(a.at) > Date.now())) continue;
        const named = Object.assign({}, a, { name: lead.name.split(" ")[0] });
        delete named.label;
        await guard.kvCommand(cfg, ["LREM", "appt:q", "1", s]);
        await guard.kvCommand(cfg, ["LPUSH", "appt:q", JSON.stringify(named)]);
        console.log("wa: name added to the held slot", phone.slice(-4));
        break;
      }
    } catch (e) { console.error("wa: appt name", e && e.message); }
  }
  await notify.leadAlert(cfg, lead);
  return { bookedAt: bookedNow };
}

// The burst this message belongs to. Waits WA_MERGE_MS (2.5 s), then reads
// the patient's inbox thread: a later plain-text message from them means
// that one will answer ({later:true}); otherwise every plain-text message
// they sent since our last word to them, within a minute, is joined into
// one ({text}). Photos, voice notes and files are never folded in — they go
// through on their own, as before.
const MEDIA_LINE = /^\[(📷|🎤|🎬|📄)/;
async function mergeBurst(cfg, phone, myTs, myText) {
  const wait = Number(process.env.WA_MERGE_MS == null ? 2500 : process.env.WA_MERGE_MS);
  if (!(wait > 0)) return {};
  await new Promise((r) => setTimeout(r, wait));
  const r = await guard.kvCommand(cfg, ["LRANGE", `ib:m:${phone}`, "0", "11"]).catch(() => ({}));
  const rows = ((r && r.result) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
  // Newest first. Anything from them after mine, in words, will answer.
  if (rows.some((m) => m.dir === "in" && Number(m.ts) > myTs && !MEDIA_LINE.test(String(m.text || "")))) return { later: true };
  const mine = [];
  for (const m of rows) {
    if (Number(m.ts) > myTs) continue;               // a photo that came after: it answers itself
    if (m.dir !== "in") break;                       // our last word to them ends the burst
    if (myTs - Number(m.ts) > 60000 || MEDIA_LINE.test(String(m.text || ""))) break;
    mine.unshift(String(m.text || ""));
  }
  if (mine.length < 2) return {};
  return { text: mine.join("\n").slice(0, 1000) };
}

// A newer plain message from the patient, within the minute the merge joins,
// that the agent itself will answer: not a photo (it answers itself), not a
// "staff" request or a STOP (each has its own short reply, which would leave
// this message unanswered).
async function overtaken(cfg, phone, myTs) {
  if (!(Number(process.env.WA_MERGE_MS == null ? 2500 : process.env.WA_MERGE_MS) > 0)) return false;
  const r = await guard.kvCommand(cfg, ["LRANGE", `ib:m:${phone}`, "0", "5"]).catch(() => ({}));
  const rows = ((r && r.result) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
  return rows.some((m) => m.dir === "in" && Number(m.ts) > myTs && Number(m.ts) - myTs <= 60000
    && !MEDIA_LINE.test(String(m.text || "")) && !require("./_staffask.js").isAsk(m.text) && !lint.asksToStop(m.text));
}

// A photo and words sent together. On 26 Nov a patient sent a photo and
// "Skin brightening and pores" in the same minute: the words were answered
// at once, and the photo analysis a few seconds later opened "mee problem
// cheppandi" as if nothing had been said. Now the photo's reply reads the
// words that came with it (within a minute, nothing from us in between), and
// those words stay quiet if the photo's reply answered them.
async function threadRows(cfg, phone, n) {
  const r = await guard.kvCommand(cfg, ["LRANGE", `ib:m:${phone}`, "0", String(n)]).catch(() => ({}));
  return ((r && r.result) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean).reverse();   // oldest first
}
function burstAround(rows, i) {
  const at = Number(rows[i].ts), out = [];
  for (let j = i - 1; j >= 0 && rows[j].dir === "in" && at - Number(rows[j].ts) <= 60000; j--) out.unshift(rows[j]);
  for (let j = i + 1; j < rows.length && rows[j].dir === "in" && Number(rows[j].ts) - at <= 60000; j++) out.push(rows[j]);
  return out;
}
// Voice notes sent one after another (30 Nov: three in four seconds got
// three replies, each opening "Namaste… mee problem cheppandi"). Each note's
// words are kept for a while; a note with a newer one behind it stays
// quiet, and the last note's reply reads all of them. The words come in out
// of order — a long note takes longer to hear — so the last one waits a
// little for the earlier ones.
const VOICE_LINE = /^\[🎤/;
async function voiceBurst(cfg, phone, myTs, heard) {
  await guard.kvCommand(cfg, ["SET", `wa:heard:${phone}:${myTs}`, String(heard).slice(0, 1000), "EX", "900"]).catch(() => {});
  const rows = await threadRows(cfg, phone, 15);
  const i = rows.findIndex((m) => m.dir === "in" && Number(m.ts) === Number(myTs));
  if (i < 0) return {};
  const burst = burstAround(rows, i).filter((m) => VOICE_LINE.test(String(m.text || "")));
  if (burst.some((m) => Number(m.ts) > Number(myTs))) return { quiet: true };
  const earlier = burst.filter((m) => Number(m.ts) < Number(myTs));
  if (!earlier.length) return {};
  const step = Number(process.env.WA_VOICE_STEP_MS == null ? 600 : process.env.WA_VOICE_STEP_MS);
  const parts = [];
  for (const m of earlier) {
    let t = "";
    for (let k = 0; k < 20 && !t; k++) {
      const r = await guard.kvCommand(cfg, ["GET", `wa:heard:${phone}:${m.ts}`]).catch(() => ({}));
      t = (r && r.result) || "";
      if (!t) await new Promise((res) => setTimeout(res, step));
    }
    if (t) parts.push(t);
  }
  return parts.length ? { text: parts.concat([heard]).join("\n").slice(0, 1000) } : {};
}
async function newerVoice(cfg, phone, myTs) {
  const rows = await threadRows(cfg, phone, 6);
  return rows.some((m) => m.dir === "in" && Number(m.ts) > Number(myTs) && Number(m.ts) - Number(myTs) <= 60000 && VOICE_LINE.test(String(m.text || "")));
}
// Two photos at once got two analyses with two different scores (52 and 55,
// 30 Nov). The first photo of a burst is answered; the ones right behind it
// stay quiet.
async function earlierPhoto(cfg, phone, myTs) {
  const rows = await threadRows(cfg, phone, 15);
  const i = rows.findIndex((m) => m.dir === "in" && Number(m.ts) === Number(myTs));
  if (i < 0) return false;
  return burstAround(rows, i).some((m) => Number(m.ts) < Number(myTs) && /^\[📷/.test(String(m.text || "")));
}
async function photoWords(cfg, phone, photoTs) {
  const rows = await threadRows(cfg, phone, 15);
  const i = rows.findIndex((m) => m.dir === "in" && Number(m.ts) === Number(photoTs));
  if (i < 0) return { text: "", upTo: 0 };
  const words = burstAround(rows, i).filter((m) => !MEDIA_LINE.test(String(m.text || "")) && String(m.text || "").trim());
  return { text: words.map((m) => String(m.text)).join("\n").slice(0, 600), upTo: words.reduce((a, m) => Math.max(a, Number(m.ts)), 0) };
}
// The photo, if any, that these words came with and that is still waiting
// for its answer (nothing from us after it yet).
async function photoWith(cfg, phone, myTs) {
  const rows = await threadRows(cfg, phone, 15);
  const i = rows.findIndex((m) => m.dir === "in" && Number(m.ts) === Number(myTs));
  if (i < 0) return 0;
  const ph = burstAround(rows, i).find((m) => /^\[📷/.test(String(m.text || "")));
  if (!ph) return 0;
  const k = rows.indexOf(ph);
  return rows.slice(k + 1).some((m) => m.dir === "out") ? 0 : Number(ph.ts);
}
// Waits (up to WA_PHOTO_WAIT_MS, 25 s) for the photo's answer; true when that
// answer took these words in, so they need no reply of their own.
async function coveredByPhoto(cfg, phone, myTs, photoTs) {
  const limit = Number(process.env.WA_PHOTO_WAIT_MS == null ? 25000 : process.env.WA_PHOTO_WAIT_MS);
  const step = Number(process.env.WA_PHOTO_STEP_MS == null ? 1500 : process.env.WA_PHOTO_STEP_MS);
  const until = Date.now() + limit;
  for (;;) {
    const c = await guard.kvCommand(cfg, ["GET", `wa:pcov:${phone}`]).catch(() => ({}));
    let cov = null; try { cov = c && c.result ? JSON.parse(c.result) : null; } catch (e) {}
    const rows = await threadRows(cfg, phone, 15);
    const k = rows.findIndex((m) => m.dir === "in" && Number(m.ts) === Number(photoTs));
    const answered = k >= 0 && rows.slice(k + 1).some((m) => m.dir === "out");
    if (cov && Number(cov.photo) === Number(photoTs) && Number(cov.upTo) >= Number(myTs)) return true;
    if (answered || Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, step));
  }
}

// Meta errors that stop every message from the number, in the owner's words.
const ACCOUNT_WIDE = {
  131042: "Meta Business lo WhatsApp billing / currency set avvaledu — Billing & payments lo payment method + currency (INR) pettandi",
  131031: "WhatsApp Business account lock ayyindi — Meta Business Suite lo chudandi",
  131048: "Spam limit — chala mandi block/report chesaru, Meta messages aapindi",
  131056: "Okate number ki chala messages — konchem aagandi",
  368: "Meta policy valla account restrict ayyindi",
};
// KV: wa:dlv:<YYYY-MM-DD>:<sent|delivered|read|failed> counts (60 days);
//     wa:fail list of {ts, ph, code, title, detail, id} (last 500).
async function recordStatuses(cfg, statuses) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  for (const st of statuses.slice(0, 20)) {
    const kind = String((st && st.status) || "");
    if (!["sent", "delivered", "read", "failed"].includes(kind)) continue;
    // INCR on a key per kind: the store refuses HINCRBY (19 Nov, the first
    // day of counts was lost to it).
    const n = await guard.kvCommand(cfg, ["INCR", `wa:dlv:${day}:${kind}`]).catch(() => ({}));
    if (n && Number(n.result) === 1) await guard.kvCommand(cfg, ["EXPIRE", `wa:dlv:${day}:${kind}`, String(60 * 86400)]).catch(() => {});
    // The desk's "❌ WhatsApp cheraledu" badge (_wafail.js): a delivered or
    // read receipt means the newest message reached them, so it comes off.
    if (kind === "delivered" || kind === "read") { await require("./_wafail.js").clear(cfg, st && st.recipient_id).catch(() => {}); continue; }
    if (kind !== "failed") continue;
    const er = (Array.isArray(st.errors) && st.errors[0]) || {};
    const ph = String(st.recipient_id || "").replace(/\D/g, "").slice(-10);
    const row = { ts: Date.now(), ph, code: Number(er.code) || 0, title: String(er.title || er.message || "").slice(0, 120),
      detail: String((er.error_data && er.error_data.details) || "").slice(0, 200), id: String(st.id || "").slice(-24) };
    console.error("wa: delivery failed", row.code, row.title, ph.slice(-4));
    await guard.kvCommand(cfg, ["LPUSH", "wa:fail", JSON.stringify(row)]).catch(() => {});
    await require("./_wafail.js").mark(cfg, ph, row).catch(() => {});
    await guard.kvCommand(cfg, ["LTRIM", "wa:fail", "0", "499"]).catch(() => {});
    // Account-wide failures stop every message, not one patient's. 19 Nov,
    // 4:45 PM: 131042 "Business eligibility payment issue — currency is not
    // configured", every send. WhatsApp itself cannot carry the warning, so
    // it goes to the owners' phones as an app notification, once in 6 hours.
    if (ACCOUNT_WIDE[row.code]) {
      const nx = await guard.kvCommand(cfg, ["SET", `ntf:wafail:${row.code}`, "1", "NX", "EX", "21600"]).catch(() => ({}));
      if (nx && nx.result) {
        try {
          const push = require("./_push.js");
          if (push.enabled()) await push.notifyCap(cfg, "settings.manage", { title: "🚨 WhatsApp messages patients ki vellatledu", body: `${ACCOUNT_WIDE[row.code]} (Meta ${row.code}). Agent replies, reminders anni aagipoyayi — ventane sari cheyyali.`.slice(0, 180), tab: "inbox", urgent: true, data: { kind: "wafail", code: String(row.code) } });
        } catch (e) { console.error("push: wa fail", e && e.message); }
      }
    }
  }
}

// Meta Cloud API: send a text reply via the Graph API.
async function sendCloud(phoneNumberId, to, text) {
  const token = process.env.WA_CLOUD_TOKEN;
  if (!token || !phoneNumberId || !to) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: "whatsapp", to, text: { body: String(text).slice(0, 4000) } }),
    });
    if (!r.ok) {
      let detail = "";
      try { detail = (await r.text()).slice(0, 300); } catch (e) {}
      console.error("wa: sendCloud failed", r.status, detail); // token expiry/quality blocks show up in runtime logs
    }
    return r.ok;
  } catch (e) {
    console.error("wa: sendCloud network error", e && e.message);
    return false;
  }
}

module.exports = async (req, res) => {
  const tok = process.env.WA_WEBHOOK_TOKEN;

  // Meta webhook verification handshake
  if (req.method === "GET") {
    const q = req.query || {};
    if (q["hub.mode"] === "subscribe" && tok && guard.safeEqual(q["hub.verify_token"], tok)) {
      return res.status(200).send(String(q["hub.challenge"] || ""));
    }
    return res.status(403).send("Forbidden");
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  // Layer 1: shared-secret token. With none configured it refuses instead of
  // standing open — otherwise a forged payload "from" the owner's number
  // could run owner commands (a broadcast to every patient).
  if (!tok || !guard.safeEqual((req.query || {}).token, tok)) {
    if (!tok) console.error("wa: WA_WEBHOOK_TOKEN is not set — refusing webhook POSTs");
    return res.status(403).json({ error: "Forbidden" });
  }

  const b = req.body || {};
  const isMeta = b && b.object === "whatsapp_business_account";
  const cfg = guard.kvConfig();

  let digits = "", text = "", profileName = "", cloud = null, imageId = "", audioId = "", videoId = "", videoMime = "", docId = "", docName = "";
  if (isMeta) {
    const entry = (b.entry && b.entry[0]) || {};
    const value = ((entry.changes && entry.changes[0]) || {}).value || {};

    // Layer 2 (Meta): only serve events addressed to our own number —
    // forged/foreign payloads are acknowledged but never replied to.
    const phoneId = String((value.metadata && value.metadata.phone_number_id) || "");
    const allow = String(process.env.WA_PHONE_ID_ALLOWLIST || "1237387512796539")
      .split(",").map((s) => s.trim()).filter(Boolean);
    if (phoneId && allow.length && allow.indexOf(phoneId) === -1) {
      console.log("wa: ignoring event for unknown phone_number_id", phoneId);
      return res.status(200).json({ ok: true });
    }

    const msg = (value.messages && value.messages[0]) || null;
    // Delivery receipts. Meta accepts a message with a 200 and only says later,
    // here, whether it reached the phone. Until 19 Nov these were thrown away,
    // so when the owner said "agent message pamputundi kani atu person ki
    // ravatledu" nothing anywhere could say which, or why. Every receipt is
    // counted by day; every failure is kept with Meta's own code and reason.
    if (!msg && Array.isArray(value.statuses) && value.statuses.length && cfg) {
      try { await recordStatuses(cfg, value.statuses); } catch (e) { console.error("wa: status record", e && e.message); }
    }
    // delivery/read status callbacks etc. — acknowledge
    if (!msg) return res.status(200).json({ ok: true });

    // De-dup: Meta redelivers the same message id if we respond slowly.
    if (cfg && msg.id) {
      try {
        const first = await guard.kvCommand(cfg, ["SET", `wa:seen:${msg.id}`, "1", "NX", "EX", "21600"]);
        if (!first.result) return res.status(200).json({ ok: true });
      } catch (e) {}
    }
    // Came from a click-to-WhatsApp ad: Meta says which ad. Kept for 30 days
    // so the lead this conversation becomes is credited to that ad, and the
    // Ads screen can say what each campaign cost per patient, not per chat.
    if (cfg && msg.referral && (msg.referral.source_type === "ad" || msg.referral.source_id)) {
      const rph = String(msg.from || "").replace(/\D/g, "").slice(-10);
      // "ad" is money being spent; "post" is an organic post with a message
      // button and nothing to switch off. Told apart only by this field, and
      // a day went into guessing which it was for want of storing it.
      const R = msg.referral;
      const ref = { ad: String(R.source_id || "").slice(0, 40), headline: String(R.headline || "").slice(0, 120), src: String(R.source_type || "").slice(0, 12).toLowerCase(), ts: Date.now(),
        // Enough to recognise the ad by on the Ads screen: an Instagram boost
        // lives in an account we cannot read, and its "headline" is often just
        // "api.whatsapp.com". Its own words, its link and its picture are not.
        body: String(R.body || "").replace(/\s+/g, " ").slice(0, 200), url: String(R.source_url || "").slice(0, 300),
        thumb: String(R.thumbnail_url || R.image_url || "").slice(0, 2000) };
      if (rph.length === 10 && ref.ad) {
        await guard.kvCommand(cfg, ["SET", `ad:ref:${rph}`, JSON.stringify(ref), "EX", String(30 * 86400)]).catch(() => {});
        // The last chat from a paid ad: _adwatch tells the owner when these stop.
        if (ref.src === "ad") await guard.kvCommand(cfg, ["SET", "ad:last", String(ref.ts), "EX", String(30 * 86400)]).catch(() => {});
        // The ad already told us the concern: the grade starts from it, and the
        // agent will not ask it again.
        const c = adConcern(ref.headline);
        if (c && c !== "academy") await qualify.absorb(cfg, rph, { problem: c }, { channel: "whatsapp" }).catch(() => {});
      }
    }

    const fromFull = String(msg.from || "").replace(/\D/g, "");
    digits = fromFull.slice(-10);
    profileName = String((value.contacts && value.contacts[0] && value.contacts[0].profile && value.contacts[0].profile.name) || "").slice(0, 60);
    cloud = { phoneNumberId: phoneId, to: fromFull };

    if (msg.type === "text") {
      text = String((msg.text && msg.text.body) || "").slice(0, 1000).trim();
    } else if (msg.type === "button") {
      text = String((msg.button && msg.button.text) || "").slice(0, 1000).trim();
    } else if (msg.type === "interactive") {
      const i = msg.interactive || {};
      const bid = String((i.button_reply && i.button_reply.id) || "");
      // Admin preview confirm buttons map straight to the typed commands.
      if (bid === "adm_ok") text = "ok";
      else if (bid === "adm_change") text = "change";
      else if (bid === "adm_cancel") text = "cancel";
      else text = String((i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title) || "").slice(0, 1000).trim();
    } else if (msg.type === "image") {
      imageId = String((msg.image && msg.image.id) || "");
      text = String((msg.image && msg.image.caption) || "").slice(0, 500).trim();
      if (!imageId) return res.status(200).json({ ok: true });
    } else if (msg.type === "audio" || msg.type === "voice") {
      audioId = String(((msg.audio || msg.voice || {}).id) || "");
      if (!audioId) return res.status(200).json({ ok: true });
    } else if (msg.type === "video") {
      // Kept only for admin Reel posting — patients get the steering reply below.
      videoId = String((msg.video && msg.video.id) || "");
      videoMime = String((msg.video && msg.video.mime_type) || "video/mp4").split(";")[0];
      text = String((msg.video && msg.video.caption) || "").slice(0, 500).trim();
      if (!videoId) return res.status(200).json({ ok: true });
    } else if (msg.type === "document") {
      // Documents are CVs for the careers flow — captured here, steered later
      // if no hiring session is active.
      docId = String((msg.document && msg.document.id) || "");
      docName = String((msg.document && msg.document.filename) || "").slice(0, 120);
      text = String((msg.document && msg.document.caption) || "").slice(0, 500).trim();
      if (!docId) return res.status(200).json({ ok: true });
    } else if (["location", "contacts"].indexOf(msg.type) !== -1) {
      // Steer to what the agent CAN handle: text, voice notes, skin/hair photos.
      await sendCloud(cloud.phoneNumberId, cloud.to,
        "Namaste! 🙏 Text, voice note leda skin/hair photo pampandi — photo pampithe ventane oka chinna skin/hair pre-assessment vastundi. 📸\n· టెక్స్ట్, వాయిస్ నోట్ లేదా ఫోటో పంపండి — ఫోటోకి వెంటనే ప్రాథమిక విశ్లేషణ వస్తుంది.");
      return res.status(200).json({ ok: true });
    } else {
      // reaction / sticker / system / unsupported — ignore silently
      return res.status(200).json({ ok: true });
    }
  } else {
    // Layer 2 (Twilio only): signature validation when configured
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    if (authToken && !twilioSignatureValid(req, authToken)) {
      return res.status(403).json({ error: "Bad signature" });
    }
    const from = String(b.From || "");                     // "whatsapp:+919876543210"
    digits = from.replace(/\D/g, "").slice(-10);           // local 10-digit
    text = String(b.Body || "").slice(0, 1000).trim();
    profileName = String(b.ProfileName || "").slice(0, 60);
  }

  // The staff inbox keeps every patient conversation; owner commands are not
  // patient conversations and stay out of it.
  const patientChat = () => cfg && digits && !admin.isAdmin(digits);
  const logOut = (t) => (patientChat() ? inbox.log(cfg, digits, { dir: "out", text: t, by: "ai" }).catch(() => {}) : null);

  // unified reply transport
  const respond = async (replyText) => {
    await logOut(replyText);
    if (isMeta) {
      await sendCloud(cloud.phoneNumberId, cloud.to, replyText);
      return res.status(200).json({ ok: true });
    }
    return twiml(res, replyText);
  };

  if (!digits || (!text && !imageId && !audioId && !videoId && !docId)) return respond(FALLBACK_REPLY);
  if (isMeta) await notify.markWindow(cfg, digits); // team alerts check this before sending plain text
  let loggedAt = 0;   // when this message went into the inbox — see the merge below
  if (patientChat()) {
    const shown = text || (imageId ? "[📷 photo]" : audioId ? "[🎤 voice note]" : videoId ? "[🎬 video]" : docId ? `[📄 ${docName || "document"}]` : "");
    loggedAt = await inbox.log(cfg, digits, { dir: "in", text: (imageId || videoId || docId) && text ? `[${imageId ? "📷" : videoId ? "🎬" : "📄"}] ${text}` : shown, photo: !!imageId, name: profileName }).catch(() => {});
  }
  // The picture is kept for the desk here, before anything can return early —
  // a chat a person has taken over, a second photo of a burst.
  let imageP = null;
  const getImage = () => imageP || (imageP = fetchMedia(imageId));
  if (imageId && loggedAt) {
    try {
      const m = await getImage();
      if (m && !m.tooBig) await require("./_chatphoto.js").keep(cfg, digits, loggedAt, m);
    } catch (e) { console.error("wa: keep photo", e && e.message); }
  }

  // Owner/admin commands (owner allowlist = ADMIN_PHONES ∪ STAFF_OWNERS;
  // explicit commands only —
  // anything else from the admin falls through to the normal agent).
  // Admin-looking command from a number that is not on the admin allowlist:
  // tell them, instead of letting the patient agent answer it.
  // "staff", "report", "results", "appointments" and "reviews" on their own
  // are words patients use — every first reply tells them to type "staff" —
  // so only the full owner forms of those ("staff add …") are caught here.
  const ADMIN_CMD = /^(templates?|staff\s+(list|add|remove|delete|roles|password)|academy\s+(booked|status|notify|msg|message)|daily\s+(post|on|off|status|topics)|weekly|funnel|referrals|checkups|blocks|insta\s+report|leads\s+report|ideas|queue|campaigns|marketing\s+report)\b/i;
  if (isMeta && !admin.isAdmin(digits) && ADMIN_CMD.test(String(text || "").trim())) {
    return respond(`🔒 Ee command *owner number* nunchi matrame pani chestundi.\n\nMee number: ${digits}\nOwner numbers: ${guard.ownerPhones().map((x) => x.slice(0, 2) + "xxxxx" + x.slice(-3)).join(", ") || "—"}\n\nMee number ni owner ga add cheyalante, existing owner number nunchi cheppandi.`);
  }

  if (isMeta && admin.isAdmin(digits)) {
    try {
      const adminReply = await admin.handle(cfg, digits, text,
        imageId ? { fetch: () => fetchMedia(imageId) } : null,
        videoId ? { id: videoId, mime: videoMime } : null);
      if (adminReply) {
        const obj = typeof adminReply === "object" ? adminReply : { text: adminReply };
        await sendCloud(cloud.phoneNumberId, cloud.to, obj.text);
        if (obj.confirm) await sendAdminConfirm(cloud.phoneNumberId, cloud.to);
        if (obj.menuRows) await sendAdminMenu(cloud.phoneNumberId, cloud.to, obj.menuRows);
        return res.status(200).json({ ok: true });
      }
    } catch (e) { console.error("wa: admin error", e && e.message); }
  }

  // Careers flow: JOBS trigger / active application session (handles CV docs).
  if (isMeta) {
    try {
      const hrReply = await hr.handle(cfg, digits, text, docId ? { id: docId, name: docName } : null);
      if (hrReply) {
        await logOut(hrReply.text);          // or the applicant looks unanswered in the inbox for ever
        if (hrReply.list) {
          await sendCloudList(cloud.phoneNumberId, cloud.to, hrReply.text, hrReply.list.button, hrReply.list.title, hrReply.list.rows);
        } else if (hrReply.buttons) {
          await sendCloudDynButtons(cloud.phoneNumberId, cloud.to, hrReply.text, hrReply.buttons);
        } else {
          await sendCloud(cloud.phoneNumberId, cloud.to, hrReply.text);
        }
        return res.status(200).json({ ok: true });
      }
    } catch (e) { console.error("wa: hr error", e && e.message); }
  }

  // Documents outside the careers flow — steer to what the agent handles,
  // once a day; after that a plain "it arrived", and the team sees it in the
  // inbox, instead of the same refusal for every file in a batch.
  if (docId) {
    const once = cfg ? await guard.kvCommand(cfg, ["SET", `wa:docmsg:${digits}`, "1", "NX", "EX", "86400"]).catch(() => ({ result: "OK" })) : { result: "OK" };
    if (once && once.result) return respond("Namaste! 🙏 Document analysis cheyalenu — text, voice note leda skin/hair photo pampandi. 📸\nJob application ki aithe *JOBS* ani pampandi. 💼");
    return respond("📄 Document vachindi 👍 Mana team chusi cheptaru.");
  }

  // Videos are only for the admin Reel pipeline — the patient agent can't
  // analyse them, so steer everyone else (and command-less admin videos).
  if (videoId) {
    return respond(admin.isAdmin(digits)
      ? "🎬 Reel post cheyali ante video tho paatu caption lo 'post: <idea>' ani pampandi (leda 'schedule: repu 6pm | <idea>')."
      : "Namaste! 🙏 Video ki analysis kudaradu andi — text, voice note leda skin/hair photo pampandi. 📸\n· టెక్స్ట్, వాయిస్ నోట్ లేదా ఫోటో పంపండి — ఫోటోకి వెంటనే ప్రాథమిక విశ్లేషణ వస్తుంది.");
  }

  // ---- Referral program: personal code out, friend's code in -------------
  if (cfg && !imageId && !audioId) {
    const raw = text.trim();
    if (/^(refer|referral|refer friend|my code|code|referral code)$/i.test(raw)) {
      const code = await referral.myCode(cfg, digits);
      const n = await referral.countFor(cfg, digits);
      return respond(`*Mee referral code: ${code}*\n\n👨‍👩‍👧 Mee friends/family ki ee code ivvandi — vaallu first visit lo cheppithe, meeru cheppi vachcharani manaki telustundi.\n${n ? `Ippativaraku mee code tho vachchina vaallu: *${n}*\n` : ""}\nShare cheyadaniki 👇 (copy chesi pampandi)\n\n_DermaLuxe by Medicare, Eluru — skin & hair treatments ki chala manchi clinic 😊 Naa referral code *${code}* cheppandi: wa.me/919959134666_`);
    }
    const cm = raw.match(/\b(DL\d{4})\b/i);
    if (cm && raw.length <= 60) {
      const out = await referral.redeem(cfg, cm[1], digits, profileName);
      if (out.ok) {
        const team = Array.from(new Set(
          String(process.env.LEAD_NOTIFY_PHONES || "9989325777,9949134666").split(",")
            .concat(guard.ownerPhones())
            .map((x) => x.replace(/\D/g, "").slice(-10)).filter((x) => x.length === 10)));
        for (const to of team) {
          await notify.teamSend(cfg, to, `*Referral*\n\n👤 ${profileName || "Patient"} (${digits})\n🔗 Code *${out.code}* — referrer: ${out.owner}\n\nEvaru cheppi vachcharo telusukovadaniki matrame — referral ki emi ivvakoodadhu (NMC 8.1(vii)).`).catch(() => {});
        }
        await notify.sendWa(out.owner, `Mee referral code tho *${profileName || "oka friend"}* DermaLuxe ki vachcharu — dhanyavadalu 🙏`).catch(() => {});
        return respond(`*Code accept ayindi*\n\n✅ *${out.code}* — mee friend mimmalni pampincharu, dhanyavadalu 🙏\n\nMee concern cheppandi, appointment chuddam 😊`);
      }
      if (out.reason === "self") return respond("😄 Adi mee own code andi — friends ki share cheyandi!\n\nAppointment kavali ante cheppandi 🙏");
      if (out.reason === "already") return respond(`Meeru already *${out.code}* code use chesaru 👍\n\nInkem kavali? Appointment book cheyala? 😊`);
      // unknown code → fall through to the normal agent (might be a typo/other text)
    }
  }

  // ---- Medicine reminder taps (_medplan.js) -------------------------------
  if (cfg && !imageId && !audioId) {
    const said = await require("./_medplan.js").reply(cfg, digits, text, Date.now()).catch(() => null);
    if (said) return respond(said);
  }

  // ---- Day-before confirm buttons + post-visit rating taps ---------------
  if (cfg && !imageId && !audioId) {
    const raw = text.trim();
    const tapped = /^(✅\s*)?vasta+nu$/i.test(raw); // button label (no emoji allowed by Meta) or typed
    if (tapped || /^(confirm|confirmed|yes)$/i.test(raw)) {
      const c = await confirmAppt(cfg, digits, !tapped);
      // "Vastanu" tapped twice, 37 seconds apart (30 Nov), got the same
      // confirmation card twice. The card goes once per slot per half hour.
      if (c) {
        const once = await guard.kvCommand(cfg, ["SET", `wa:cfcard:${digits}:${c.at}`, "1", "NX", "EX", "1800"]).catch(() => ({ result: "OK" }));
        if (!(once && once.result)) return isMeta ? res.status(200).json({ ok: true, confirmedAgain: true }) : twiml(res, "");
      }
      if (c) return respond(`✅ *Confirmed!* Thank you ${c.name || ""} 🙏\n\n📅 ${admin.fmtIst(c.at)}\n📍 DermaLuxe by Medicare, Rama Mahal, Kasturi Vari Street, Opp. Happy Mobiles, Eluru\n\nSee you! Emaina doubts unte ikkade adagandi 😊`);
    }
    if (/^(🔁\s*)?reschedule$/i.test(raw)) {
      text = "Naa appointment reschedule cheyali — next available slots chupinchu";
      // Three patients tapped Reschedule on 30 Nov and none picked a new time;
      // the desk only found out by reading the chats. The desk hears at once
      // (once per patient per six hours), so a call can fix the time.
      try {
        const nx = await guard.kvCommand(cfg, ["SET", `ntf:resch:${digits}`, "1", "NX", "EX", "21600"]).catch(() => ({}));
        const push = require("./_push.js");
        if (nx && nx.result && push.enabled()) await push.notifyCap(cfg, "leads.view", {
          title: `🔁 Reschedule — ${profileName || digits.slice(-4)}`,
          body: `Kotta time inka cheppaledu — call chesi fix cheyandi · ${digits}`,
          tab: "leads", data: { kind: "reschedule", phone: digits },
        });
      } catch (e) { console.error("push: reschedule", e && e.message); }
    }
    const rm = raw.match(/^[⭐👍😐]?\s*([1-5])(?:\s|$)/u);
    if (rm) {
      const pend = await guard.kvCommand(cfg, ["GET", `rv:ask:${digits}`]).catch(() => ({}));
      if (pend && pend.result) return respond(await recordRating(cfg, digits, Number(rm[1]), pend.result, profileName));
    }
  }

  // Marketing opt-out/in: STOP blocks broadcast templates (the optout set);
  // utility appointment reminders and normal chat keep working.
  if (cfg && !imageId && !audioId) {
    // "Calls, messages cheyakandi" in their own words: the same no as STOP —
    // off the nudges and broadcasts, a D for the desk — but the agent still
    // answers them in one line (the editor makes sure there is no question).
    let lastOut = "";
    try { const lr = await guard.kvCommand(cfg, ["LRANGE", `ib:m:${digits}`, "0", "5"]).catch(() => ({})); const o0 = ((lr && lr.result) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).find((m) => m && m.dir === "out"); lastOut = (o0 && o0.text) || ""; } catch (e) {}
    if (!/^(stop|unsubscribe|opt\s*out)$/i.test(text.trim()) && (lint.asksToStop(text) || lint.refusesCall(text, lastOut))) {
      await guard.kvCommand(cfg, ["SADD", "optout", digits]).catch(() => {});
      try { await qualify.absorb(cfg, digits, {}, { opted_out: true, text }); } catch (e) {}
      console.log("wa: asked not to be called or messaged — opted out", digits.slice(-4));
    }
    if (/^(stop|unsubscribe|opt\s*out)$/i.test(text.trim())) {
      await guard.kvCommand(cfg, ["SADD", "optout", digits]).catch(() => {});
      // STOP is a no to the desk as well: off the A list, out of the call queue.
      try { if (await qualify.read(cfg, digits)) await qualify.absorb(cfg, digits, {}, { opted_out: true }); } catch (e) {}
      return respond("✅ Done — ika meeku offers/promotional messages pampamu. 🙏\nAppointments & skin/hair questions ki eppudaina message cheyochu!\n(Offers malli kavali ante *START* ani pampandi)");
    }
    if (/^(start|subscribe)$/i.test(text.trim())) {
      await guard.kvCommand(cfg, ["SREM", "optout", digits]).catch(() => {});
      try { if (await qualify.read(cfg, digits)) await qualify.absorb(cfg, digits, {}, { opted_out: false }); } catch (e) {}
      return respond("💖 Welcome back! Offers & updates malli vastayi. 🙏");
    }
  }

  // Layer 3: rate limits — per phone + global daily
  // 30 an hour. At 15, a patient booking in a quick back-and-forth of short
  // replies and button taps (11 Nov: "Op charges" mid-booking) was told
  // "please wait".
  const perPhone = await guard.rateLimit(cfg, `rl:wa:h:${digits}`, 30, 3600);
  if (!perPhone.allowed) {
    // Said once per phone per two hours. It used to go out on every message
    // over the limit, and on 7 Nov one patient was told "please wait" eight
    // times in a row — a loop, to anyone reading it. The message is already
    // in the inbox and _rescue pages a human, so a silent 200 loses nothing.
    const first = cfg ? await guard.kvCommand(cfg, ["SET", `wa:wait:${digits}`, "1", "NX", "EX", "7200"]).catch(() => ({})) : { result: "OK" };
    if (first && first.result) return respond("Please wait a bit — our team will get back to you. 🙏 · కాసేపు ఆగండి, మా team మీకు reply చేస్తుంది.");
    return isMeta ? res.status(200).json({ ok: true, muted: true }) : twiml(res, "");
  }
  const globalCap = await guard.rateLimit(cfg, `rl:wa:g:${guard.today()}`, 400, 90000);
  if (!globalCap.allowed) return respond(FALLBACK_REPLY);

  // Stopped for abuse (_abuse.js): the message is in the inbox, nothing else.
  if (patientChat() && await require("./_abuse.js").muted(cfg, digits)) {
    return isMeta ? res.status(200).json({ ok: true, muted: true }) : twiml(res, "");
  }

  // A colleague has taken this conversation over: the agent stays quiet and
  // the people who can answer are told there is a message waiting.
  if (patientChat()) {
    const hum = await inbox.human(cfg, digits);
    if (hum) {
      const ping = await guard.kvCommand(cfg, ["SET", `ib:ping:${digits}`, "1", "NX", "EX", "300"]).catch(() => ({}));
      if (ping && ping.result) {
        try {
          const push = require("./_push.js");
          if (push.enabled()) await push.notifyCap(cfg, "inbox.view", {
            title: `💬 ${profileName || digits}`,
            body: String(text || "[media]").slice(0, 140),
            tab: "inbox", urgent: true, data: { kind: "inbox", phone: digits },
          });
        } catch (e) { console.error("push: inbox", e && e.message); }
      }
      return isMeta ? res.status(200).json({ ok: true, human: true }) : twiml(res, "");
    }
  }

  // "Staff" — they want a person. Said, and the team told; see _staffask.js.
  if (patientChat() && !imageId && !audioId && SA.isAsk(text)) {
    const sk = `wa:h:${digits}`;
    const h0 = await getHistory(cfg, sk);
    const lastAsk = h0.map((t) => String((t && t.u) || "")).reverse().find((u) => u && !SA.isAsk(u)) || "";
    const open = SA.openNow();
    await SA.alert(cfg, { phone: digits, name: profileName, last: lastAsk, open }).catch((e) => console.error("wa: staff ask", e && e.message));
    const said = SA.reply(open);
    h0.push({ u: text, a: said });
    await saveHistory(cfg, sk, h0);
    return respond(said);
  }

  if (process.env.WA_AGENT_ENABLED !== "1" || !process.env.ANTHROPIC_API_KEY) {
    return respond(FALLBACK_REPLY);
  }

  // Two or three messages in one breath get one answer. "Hair fall" and
  // "Dandruff" a second apart used to get two replies, and "Dermaluxe" + "?"
  // two identical greetings — 177 times in the fortnight to 14 Nov. Each
  // plain text message waits a moment; if the patient has written again it
  // stays quiet, and the newest one answers all of them together.
  if (isMeta && cfg && loggedAt && text && !imageId && !audioId && !videoId && !docId) {
    try {
      const mg = await mergeBurst(cfg, digits, loggedAt, text);
      if (mg.later) return res.status(200).json({ ok: true, merged: true });
      if (mg.text) text = mg.text;
    } catch (e) { console.error("wa: merge", e && e.message); }
  }
  // Words that came with a photo: the photo's answer takes them in.
  if (isMeta && cfg && loggedAt && text && !imageId && !audioId && !videoId && !docId) {
    try {
      const ph = await photoWith(cfg, digits, loggedAt);
      if (ph && await coveredByPhoto(cfg, digits, loggedAt, ph)) return res.status(200).json({ ok: true, merged: true, withPhoto: true });
    } catch (e) { console.error("wa: photo words", e && e.message); }
  }

  const histKey = `wa:h:${digits}`;
  const hist = cfg ? await getHistory(cfg, histKey) : [];
  const firstTurn = hist.length === 0;

  // Keyword campaigns ("Reply GLOW" CTAs on posts): single-word matches get the
  // campaign offer directly and count the hit; Claude sees it in history after.
  if (cfg && !imageId && !audioId) {
    const kw = text.trim().toLowerCase();
    if (/^[a-z0-9]{2,16}$/.test(kw)) {
      try {
        const c = await guard.kvCommand(cfg, ["GET", `camp:${kw}`]);
        if (c && c.result) {
          const camp = JSON.parse(c.result);
          const hitKey = `camphit:${kw}:${guard.today()}`;
          try {
            const n = await guard.kvCommand(cfg, ["INCR", hitKey]);
            if (Number(n.result) === 1) await guard.kvCommand(cfg, ["EXPIRE", hitKey, "7776000"]);
          } catch (e) {}
          hist.push({ u: `[campaign ${kw}] ` + text, a: camp.reply });
          await saveHistory(cfg, histKey, hist);
          return respond(camp.reply);
        }
      } catch (e) {}
    }
  }
  // "Services" / "menu": the treatment list, tappable — no model turn needed.
  if (isMeta && cfg && !imageId && !audioId && MENU_ASK.test(text)) {
    await sendCloudMenu(cloud.phoneNumberId, cloud.to, cfg);
    hist.push({ u: text, a: "[Treatment menu list pampanu — patient okati tap chesthe aa treatment gurinchi explain cheyi, tarvata concern/slot ki move avvu]" });
    await saveHistory(cfg, histKey, hist);
    await logOut("🗂 Treatments list");
    return res.status(200).json({ ok: true, menu: true });
  }
  // Returning patient? (24h chat history gone, but the 180-day profile remains)
  const profile = firstTurn ? await getProfile(cfg, digits) : null;
  const apptLine = await apptCtx(cfg, digits, text);
  // Academy chat, or an enrolled student? Decided before anything
  // patient-shaped is added (owner, 13 Nov: "academy lead ki academy
  // cheppali" — see _acadmode.js).
  const AM = require("./_acadmode.js");
  let acadStudent = null, acadAd = null;
  if (cfg) {
    try {
      const idr = await guard.kvCommand(cfg, ["GET", `acad:ph:${digits}`]).catch(() => ({}));
      if (idr && idr.result) { const sr = await guard.kvCommand(cfg, ["GET", `acad:st:${idr.result}`]).catch(() => ({})); acadStudent = sr && sr.result ? JSON.parse(sr.result) : null; }
    } catch (e) {}
    try { const ar = await guard.kvCommand(cfg, ["GET", `ad:ref:${digits}`]).catch(() => ({})); acadAd = ar && ar.result ? JSON.parse(ar.result) : null; } catch (e) {}
  }
  let acad = AM.detect({ text, hist, student: acadStudent, ad: acadAd });
  // non-empty = an academy enquiry, where fees may be said. A student is not
  // being sold a seat, so the seat count stays out of their chat.
  const acadLine = acad === "student" ? "" : await academyCtx(cfg, hist, acad === "lead" ? "academy" : text);
  // Our own patient asking how to use their medicine: the doctor hears of it
  // and the agent is told not to treat them as a new enquiry (_promises.js).
  let medLine = "";
  try {
    const promises = require("./_promises.js");
    if (cfg && patientChat() && promises.medicineQuestion(text) && await promises.existingPatient(cfg, digits)) {
      medLine = promises.PATIENT_CTX;
      await promises.tellDoctor(cfg, digits, profileName, text);
    }
  } catch (e) { console.error("wa: medicine question", e && e.message); }

  let extraCtx = nowIstCtx() + apptLine + medLine + (cfg ? await deskSaid(cfg, digits) : "") + acadLine + (profile && profile.name
    ? `[returning patient — name: ${profile.name}${profile.concern ? ", last concern: " + profile.concern : ""}] `
    : "");
  // The desk sent this patient times to pick from (staff "⏰ Slots pampu") and
  // they have tapped one: say so, so the agent holds that slot rather than
  // asking what the "Repu 11:00 AM" is about.
  let deskPick = null;
  if (cfg) {
    try {
      const sr = await guard.kvCommand(cfg, ["GET", `slots:sent:${digits}`]).catch(() => ({}));
      const offer = sr && sr.result ? JSON.parse(sr.result) : null;
      const pick = offer && Array.isArray(offer.slots) ? offer.slots.find((x) => String(x.label).toLowerCase() === String(text || "").trim().toLowerCase()) : null;
      if (pick) {
        const iso = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(pick.at));
        deskPick = { label: pick.label, iso };
        extraCtx += `[OUR TEAM SENT THIS PATIENT TIMES TO PICK FROM, AND THEY PICKED "${pick.label}". Hold exactly that slot now: say it is held and the team will call to confirm, and put "slot_ts":"${iso}" in lead. Ask their name in the same reply only if it is not known.] `;
      }
    } catch (e) {}
  }
  // What the qualifier already knows (how far they are, what is still unasked),
  // where the chat came from, and whether this "message" is Meta's ad prefill
  // rather than the patient's own words.
  let known = "", adLead = "";
  if (cfg) {
    // Somebody the clinic has already treated is not a stranger.
    known = await memory.contextLine(cfg, digits).catch(() => "");
    extraCtx += known;
    const qrec0 = await qualify.read(cfg, digits);
    if (qrec0) extraCtx += qualify.contextLine(qrec0);
    // This person's goal, from what the desk and the qualifier already know.
    try {
      const lr = await guard.kvCommand(cfg, ["LRANGE", "dl_leads", "0", "199"]).catch(() => ({}));
      let last = null;
      for (const x of ((lr && lr.result) || [])) { try { const l = JSON.parse(x); if (String(l.phone || "").replace(/\D/g, "").slice(-10) === digits) { last = l; break; } } catch (e) {} }
      const lk = last ? `${last.ts}|${digits}` : "";
      const [stR, ocR] = lk ? await Promise.all([guard.kvCommand(cfg, ["HGET", "dl_status", lk]).catch(() => ({})), guard.kvCommand(cfg, ["HGET", "dl_outcome", lk]).catch(() => ({}))]) : [{}, {}];
      const f0 = (qrec0 && qrec0.facts) || {};
      if (!acad) acad = AM.detect({ text, hist, concern: (last && last.concern) || f0.problem || "", type: last && last.type, ad: acadAd });
      // The patient's own words and the ad they came from count too (owner,
      // 3 Dec: everyone who needs a transplant gets the transplant goal). The
      // saved concern often says only "Hair fall" while the chat says "bald
      // ayyindi", and a new chat has no saved concern at all.
      const GL = require("./_goal.js");
      const saidAll = [text].concat(hist.slice(-6).map((h) => h && h.u)).filter(Boolean).join(" ");
      let adR = null;
      try { adR = JSON.parse(((await guard.kvCommand(cfg, ["GET", `ad:ref:${digits}`]).catch(() => ({}))) || {}).result || "null"); } catch (e) {}
      const htSaid = GL.HT.test(saidAll) || (adR && adR.headline && adConcern(adR.headline) === "hair transplant");
      const baseConcern = (last && last.concern) || f0.problem || "";
      const g = GL.goalFor({
        concern: acad === "lead" ? "Academy course enquiry" : htSaid && !GL.HT.test(baseConcern) ? (baseConcern + " · hair transplant / baldness").replace(/^ · /, "") : baseConcern || (/hair ?fall|hairfall|juttu|hair loss/i.test(saidAll) ? "hair fall" : ""), type: last && last.type, km: qrec0 ? qrec0.km : null, intent: f0.intent,
        status: stR && stR.result, outcome: ocR && ocR.result, booked: /upcoming appointment/.test(apptLine), treatedBefore: !!known,
        name: (last && last.name) || f0.name || (profile && profile.name) || "", slot: last && (last.slot || last.date),
      });
      // A student has no sales goal — the student line below says what to do.
      if (acad !== "student") extraCtx += require("./_goal.js").contextLine(g);
      // Concern known, town known, no appointment yet: this reply offers the
      // slots. The ladder's third rung is the town, and on 8 Nov the agent
      // learned it and then asked another question instead of a time.
      const concernKnown = !!((last && last.concern) || f0.problem);
      const townKnown = !!(qrec0 && (qrec0.km != null || qrec0.place || f0.village || f0.place));
      // Not for a job seeker: on 13 Nov one finished her application, said
      // "Ok", and was offered "Repu 11:30 AM" — which she took for an interview.
      const slotsFit = ["clinic_consult", "video_consult", "ht_consult", "ht_date", "return_visit"].includes(g.key);
      if (!acad && slotsFit && hist.length >= 2 && concernKnown && townKnown && !/upcoming appointment/.test(apptLine)) extraCtx += '[OFFER SLOTS NOW — concern and town are known; put 6-9 "slots" in this reply] ';
    } catch (e) {}
    const ar0 = await guard.kvCommand(cfg, ["GET", `ad:ref:${digits}`]).catch(() => ({}));
    try {
      const ref0 = ar0 && ar0.result ? JSON.parse(ar0.result) : null;
      if (ref0 && ref0.headline) {
        extraCtx += `[came from our ad: "${ref0.headline}"] `;
        adLead = adConcern(ref0.headline);
        // The first replies of an ad conversation: the concern is known, go for the slot.
        if (adLead && adLead !== "academy" && hist.length < 3) extraCtx += `[AD LEAD — concern from the ad: ${adLead}. Do not ask what concern; confirm it in one line and ask how long / offer slots. A slot within 3 replies.] `;
      }
    } catch (e) {}
  }
  extraCtx += AM.line(acad, acadStudent);
  if (lint.isMetaPrefill(text)) extraCtx += acad
    ? "[This is Meta's click-to-WhatsApp prefill from an Academy ad or post, not their own words — reply in Tenglish about the DermaLuxe Academy course and ask their name; do not ask about a skin or hair concern] "
    : adLead && adLead !== "academy"
    ? `[This is Meta's click-to-WhatsApp prefill, not the patient's words — reply in Tenglish, own the concern "${adLead}" from the ad in one warm line, do not ask what concern they have] `
    : "[This is Meta's click-to-WhatsApp prefill, not the patient's words — reply in Tenglish and ask what concern they have] ";

  const ownerRules = cfg ? await rules.block(cfg).catch(() => "") : "";
  // Two openers, running side by side on the same day's ads. The first line
  // is the one thing every later number hangs off, and until now it changed
  // with no way to tell whether it had helped.
  const ab = require("./_abtest.js");
  let abLine = "";
  // The openers are patient lines ("mee problem cheppandi", "consultation
  // free") — an Academy chat or a student gets none of them, and is not
  // counted in the test.
  if (cfg && firstTurn && !acad) { try { abLine = await ab.opener(cfg, digits); } catch (e) {} }
  else if (cfg) { try { await ab.note(cfg, digits, "reply"); } catch (e) {} }
  // The opener asks "mee problem cheppandi". To "Hi" that is right. To "How
  // many sessions are required?" or "Private parts ki laser vintundha" it
  // was glued on in front of the answer, asking for what they had just said.
  // Then only the greeting goes first and the question is answered.
  // An ad that already named the concern counts as said, too.
  const greetOnly = !(adLead && adLead !== "academy")
    && (String(text || "").split(/\n+/).every((l) => GREET_ONLY.test(l.trim())) || lint.isMetaPrefill(text));
  const abRule = !abLine ? ""
    : greetOnly ? `\n\nOPENER: start this reply with exactly this line, then carry on as usual:\n${abLine}`
    : `\n\nOPENER: their first message already says what they want. Start with only "Namaste 🙏 DermaLuxe by Medicare nunchi" and answer what they asked straight away — do not ask what their problem is.`;
  // Would they rather listen? A voice note in, a request in words, or a
  // preference they set earlier (a month) — then the reply is spoken too.
  let speak = !!audioId;
  if (cfg && !audioId) {
    if (VOICE_ASK.test(text)) { speak = true; await guard.kvCommand(cfg, ["SET", `wa:voice:${digits}`, "1", "EX", String(30 * 86400)]).catch(() => {}); }
    else { const vp = await guard.kvCommand(cfg, ["GET", `wa:voice:${digits}`]).catch(() => ({})); speak = !!(vp && vp.result); }
  }
  const fast = !imageId && !audioId && isSimpleTurn(text);
  const t0 = Date.now();
  // Where a slow reply spends its time. On 7 Dec one ran past sixty seconds
  // and died with nothing in the log to say which step was slow.
  const slow = (step) => { const ms = Date.now() - t0; if (ms > 25000) console.log("wa: slow", step, ms + "ms"); };
  let out;
  let voiceScript = "";
  try {
    if (imageId) {
      // 📸 Photo → Claude vision pre-assessment (shares the site's global AI cap)
      const imgL = await guard.rateLimit(cfg, `rl:wa:img:${digits}`, 3, 86400);
      const gCap = await guard.rateLimit(cfg, `rl:an:g:${guard.today()}`, 300, 90000);
      if (!imgL.allowed || !gCap.allowed) {
        return respond("Photo analysis limit ayipoindi 🙏 — www.dermaluxe.ai lo FREE full AI analysis try cheyandi, leda mee concern text chesi pampandi.\n· ఫోటో విశ్లేషణ పరిమితి అయిపోయింది — వెబ్‌సైట్‌లో ఉచిత పూర్తి విశ్లేషణ చేయవచ్చు.");
      }
      const media = await getImage();
      if (media && media.tooBig) return respond("Photo chala pedda undi 🙏 — normal quality photo malli pampandi.\n· ఫోటో చాలా పెద్దగా ఉంది — మామూలు క్వాలిటీలో పంపండి.");
      if (!media) return respond("Photo download avvaledu 🙏 — konchem sepu agi malli pampandi, leda text type cheyandi.\n· ఫోటో డౌన్‌లోడ్ కాలేదు — మళ్ళీ ప్రయత్నించండి.");
      // Words sent with the photo (see photoWords): give them a moment to land.
      if (isMeta && cfg && loggedAt) {
        try {
          const gap = Number(process.env.WA_MERGE_MS == null ? 2500 : process.env.WA_MERGE_MS) + 500 - (Date.now() - loggedAt);
          if (gap > 0) await new Promise((r) => setTimeout(r, gap));
          if (await earlierPhoto(cfg, digits, loggedAt)) {
            console.log("wa: second photo of a burst — the first one's reply covers it", digits.slice(-4));
            return res.status(200).json({ ok: true, merged: true, photoBurst: true });
          }
          const pw = await photoWords(cfg, digits, loggedAt);
          if (pw.text) {
            if (!text || pw.text.indexOf(text) < 0) text = [text, pw.text].filter(Boolean).join("\n");
            await guard.kvCommand(cfg, ["SET", `wa:pcov:${digits}`, JSON.stringify({ photo: loggedAt, upTo: pw.upTo }), "EX", "300"]).catch(() => {});
          }
        } catch (e) { console.error("wa: photo words", e && e.message); }
      }
      out = await askClaudeVision(hist, media, text, profileName, extraCtx, ownerRules + abRule);
      text = "[📷 photo]" + (text ? " " + text : "");
    } else {
      if (audioId) {
        // 🎤 Voice note → Gemini transcription → normal Claude flow
        const vcL = await guard.rateLimit(cfg, `rl:wa:vc:${digits}`, 10, 86400);
        if (!vcL.allowed) return respond("Ee roju voice limit ayipoindi 🙏 — text type chesi pampandi.\n· ఈరోజు వాయిస్ పరిమితి అయిపోయింది — టైప్ చేసి పంపండి.");
        const media = await fetchMedia(audioId);
        const heard = media && !media.tooBig ? await transcribeVoice(media.base64, media.mime) : null;
        if (!heard) {
          return respond("Voice note vinipinchaledu 🙏 — dayachesi text type chesi pampandi.\n· వాయిస్ నోట్ వినిపించలేదు — దయచేసి టైప్ చేసి పంపండి.");
        }
        text = String(heard).slice(0, 1000).trim();
        if (isMeta && cfg && loggedAt) {
          const vb = await voiceBurst(cfg, digits, loggedAt, text).catch(() => ({}));
          if (vb.quiet) {
            console.log("wa: voice note with a newer one behind it — that one answers both", digits.slice(-4));
            return res.status(200).json({ ok: true, merged: true, voiceBurst: true });
          }
          if (vb.text) text = vb.text;
        }
      }
      out = await askClaude(hist, text, profileName, speak ? extraCtx + VOICE_CTX : extraCtx, ownerRules + abRule, fast ? { model: FAST_MODEL() } : undefined);
      if (speak) {
        // Pull the TTS script line out of the visible reply.
        const vm = String(out.reply || "").match(/\n?\s*VOICE_SCRIPT\s*:\s*([\s\S]+?)\s*$/);
        if (vm) {
          voiceScript = vm[1].trim().slice(0, 450);
          out.reply = String(out.reply).slice(0, vm.index).trim() || FALLBACK_REPLY;
        }
      }
      if (audioId) text = "[🎤] " + text;
      // The model itself noticed they would rather listen.
      if (out.voice === true && cfg && !speak) { speak = true; await guard.kvCommand(cfg, ["SET", `wa:voice:${digits}`, "1", "EX", String(30 * 86400)]).catch(() => {}); }
    }
  } catch (e) {
    console.error("wa: ai error", e && e.message);
    // The clinic-card fallback goes once per phone per two hours. When the AI
    // account ran dry on 7 Nov (15:28–16:50) every message from the same four
    // patients was answered with the same card; the second and later ones
    // are answered to Meta only, and _rescue has already alerted the team.
    const first = cfg ? await guard.kvCommand(cfg, ["SET", `wa:fb:${digits}`, "1", "NX", "EX", "7200"]).catch(() => ({})) : { result: "OK" };
    if (first && first.result) return respond(FALLBACK_REPLY);
    return isMeta ? res.status(200).json({ ok: true, muted: true }) : twiml(res, "");
  }

  // The opener. On 9 Nov, 10 of 40 chats stopped at the first reply, which
  // asked "which language?" with Telugu / English / Hindi buttons. A bare
  // greeting is now answered with one question about the concern, and these
  // three buttons ride on it whether or not the model remembered them.
  if (firstTurn && fast && !(Array.isArray(out.buttons) && out.buttons.length)) out.buttons = ["Skin", "Hair", "📅 Book Now"];

  // Overtaken while writing. The merge above waits 2.5 seconds, but a reply
  // takes ten or fifteen to write, and patients type in between: on 16 Nov
  // "1 year+" was answered "meeru e ooru nundi?" a second after "How much
  // cost" arrived, and the cost came in a second reply; a laser question got
  // the same answer twice. If they wrote again (in words, within the minute
  // the merge joins) while this reply was being written, this one stays
  // quiet: the newer message's handler reads everything since our last word
  // and answers it all at once.
  if (isMeta && cfg && loggedAt && text && !imageId && !audioId && !videoId && !docId && await overtaken(cfg, digits, loggedAt)) {
    console.log("wa: reply dropped — the patient wrote again while it was being written", digits.slice(-4));
    return res.status(200).json({ ok: true, merged: true, overtaken: true });
  }

  // Save what the agent learned, re-score, tell the desk if it just became an A.
  let qrec = null;
  if (cfg) {
    try {
      const im = await inbox.meta(cfg, digits);
      const oo = await guard.setHas(cfg, "optout", digits);
      qrec = await qualify.absorb(cfg, digits, out.qual || {}, { inboundCount: (im && im.inCount) || hist.length + 1, photo_sent: !!imageId, opted_out: oo, channel: "whatsapp", text,
        status: /last visit|came \d+ times/.test(known) ? "visited" : undefined });   // a patient who has been here is graded as one
      await qualify.react(cfg, digits, qrec, { name: (out.lead && out.lead.name) || profileName });
    } catch (e) { console.error("wa: qualify", e && e.message); }
    slow("model");
    // The editor: a deterministic read of the reply before it goes out.
    try { out = await lint.check(cfg, out, text, hist.slice(-3).map((t) => t.a), { profileName, channel: "wa", analysis: !!imageId, academy: !!acadLine, booked: /upcoming appointment/.test(apptLine), deadline: t0 + 30000, known: `${apptLine} ${hist.slice(-6).map((h) => h && h.u).join(" ")}` }); }
    catch (e) { console.error("wa: lint", e && e.message); }
    slow("editor");
    // Once more just before it goes: the reply and the editor take seconds,
    // and on 26 Nov "Ok" and "I'll come today" eleven seconds apart got two
    // answers each saying the same thing.
    if (isMeta && loggedAt && text && !imageId && !audioId && !videoId && !docId && await overtaken(cfg, digits, loggedAt)) {
      console.log("wa: reply dropped late — the patient wrote again", digits.slice(-4));
      return res.status(200).json({ ok: true, merged: true, overtaken: true });
    }
    // The hard price block (owner, 9 Nov), after the editor: a treatment price
    // of ₹500 or more leaves the reply with its sentence, text and photo
    // replies alike. The owner's "bands" policy and an academy enquiry (its
    // fees are published) are the two cases where a number may stand.
    try {
      const pol = await require("./_prices.js").load(cfg);
      // Under "bands" the owner's own ranges stand and nothing else does: until
      // 14 Nov this whole block was skipped in bands mode, so a figure the
      // model made up for a treatment not on the list would have gone out.
      if (!acadLine) {
        const allow = require("./_prices.js").allowSet(pol);
        // The closing line names the consultation fee only when the policy
        // has one, and never for a hair transplant chat — that assessment is
        // the owner's own package offer and the brief says what it costs.
        const ht = adLead === "hair transplant" || /transplant|graft|\bfue\b|\bdhi\b/i.test(String(out.reply || "") + " " + text)
          || require("./_goal.js").HT.test(hist.slice(-8).map((h) => h && h.u).filter(Boolean).join(" "));
        const fee = !ht && pol.mode !== "none" && pol.consult ? pol.consult : 0;
        // The one treatment price that may stand (owner, 3 Dec 2026, "cheyyi"):
        // the hair transplant package in a hair transplant chat. 23 of 56
        // transplant enquiries in a month asked the price; the agent could not
        // say the ₹59,999 the poster and the website already print, and the
        // patient went quiet. Only while the package runs, only in such a chat.
        if (ht) for (const n of lint.htAllowed()) allow.add(n);
        const cut = lint.stripTreatmentPrices(out.reply, { allow, fee, htAmounts: ht });
        if (cut.removed.length) { console.log("wa: price removed", digits.slice(-4), cut.removed.join(",")); out.reply = cut.reply; }
        // The spoken reply is cut out of the text before the editor runs, so
        // it needs the same block — or the patient hears the price the text
        // no longer carries.
        if (voiceScript) {
          const vc = lint.stripTreatmentPrices(voiceScript, { allow, fee });
          if (vc.removed.length) { console.log("wa: price removed (voice)", digits.slice(-4)); voiceScript = vc.reply; }
        }
      }
    } catch (e) { console.error("wa: price block", e && e.message); }
  }

  // Propositions or abuse: one line, then the number goes quiet.
  if (out.abuse === true && patientChat()) {
    try { await require("./_abuse.js").mute(cfg, digits, profileName, text); } catch (e) { console.error("wa: abuse", e && e.message); }
    out = { reply: require("./_abuse.js").LINE, lead: null };
    speak = false;
  }

  let justBooked = 0;
  // A tap on a time the desk offered is a booking, whatever the model wrote.
  if (deskPick && !(out.lead && out.lead.slot_ts)) {
    out.lead = Object.assign({ name: "", concern: "Consultation", heat: "hot" }, out.lead || {}, { slot: deskPick.label, slot_ts: deskPick.iso });
    console.log("wa: desk-offered slot picked", digits.slice(-4), deskPick.iso);
  }
  // Asking the price is not choosing a time: nothing is blocked for them.
  try {
    const promises = require("./_promises.js");
    if (!deskPick && promises.priceOnly(text)) {
      if (out.lead) { delete out.lead.slot_ts; delete out.lead.slot; }
      out.reply = promises.unblock(out.reply);
    }
  } catch (e) {}
  // The model said a slot is held but sent no time with it: read the slot from
  // the patient's own words, so the booking reaches the desk (7 Nov, Prasanthi).
  // Then from the reply itself, when it names exactly one time and says it is
  // done — between 6 and 11 Nov five more patients were told "slot hold
  // chesanu" with no booking behind it, because the time had been picked a
  // message earlier ("Location ekda" → "*Repu 11:30 AM* slot hold chesanu").
  try {
    const sp = require("./_slotparse.js");
    if (sp.HELD.test(String(out.reply || "")) && !(out.lead && out.lead.slot_ts)) {
      const ts = sp.parseSlot(text) || sp.slotInReply(out.reply);
      if (ts) {
        let prev = null;
        const lr = await guard.kvCommand(cfg, ["LRANGE", "dl_leads", "0", "99"]).catch(() => ({}));
        for (const x of ((lr && lr.result) || [])) { try { const l = JSON.parse(x); if (String(l.phone || "").replace(/\D/g, "").slice(-10) === digits) { prev = l; break; } } catch (e) {} }
        out.lead = Object.assign({ name: (prev && !/\(WhatsApp peru\)|peru cheppaledu/.test(prev.name || "") && prev.name) || "", concern: (prev && prev.concern) || "Consultation", heat: "hot" }, out.lead || {}, { slot: text.slice(0, 40), slot_ts: ts });
        console.log("wa: slot read from the chat (no slot_ts)", digits.slice(-4), ts);
      }
    }
  } catch (e) {}
  // "Hold chesanu" with no time in it is a promise with nothing behind it. On
  // 30 Nov a patient who asked for "repu evening" was told "repu Tuesday
  // evening first slot mee peruna hold chesanu" — no time was fixed, nothing
  // reached the desk, and her old slot stayed. Such a sentence goes, and the
  // patient is asked for the time instead.
  try {
    const sp = require("./_slotparse.js");
    const r0 = String(out.reply || "");
    if (sp.HELD.test(r0) && !(out.lead && out.lead.slot_ts) && !/\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/i.test(r0)) {
      const kept = r0.split(/(?<=[.!?🙏])\s+|\n+/).filter((s) => !sp.HELD.test(s)).join(" ").trim();
      out.reply = (kept ? kept + "\n\n" : "") + "Exact time okati cheppandi andi — appude aa slot mee peru meeda hold chestanu 🙏";
      console.log("wa: 'hold chesanu' with no time — asked for the time instead", digits.slice(-4));
    }
  } catch (e) {}
  if (out.lead && (out.lead.name || out.lead.slot_ts || out.lead.date || out.lead.slot)) {
    try {
      const st = await storeLead(cfg, Object.assign({}, out.lead, { profile: profileName }), digits, text);
      justBooked = (st && st.bookedAt) || 0;
    } catch (e) {}
  }
  // No lead from the model this turn: if the grading says this chat is an A
  // or B with a known problem, it goes on the Leads screen anyway (_chatlead).
  else if (cfg && !acadLine) {
    try { await require("./_chatlead.js").ensure(cfg, digits, { profile: profileName, last: text, alert: true }); } catch (e) { console.error("wa: chat lead", e && e.message); }
  }
  if (justBooked && cfg) {
    // Meta learns who actually fixes a slot, not who merely says hello — and
    // the scoreboard learns how many replies a booking took, ad vs organic.
    const eventId = "sch-" + crypto.createHash("sha256").update(`${digits}|${justBooked}`).digest("hex").slice(0, 24);
    capi.send("Schedule", { phone: digits, eventId, custom: { content_name: String((out.lead && out.lead.concern) || "").slice(0, 60), source: adLead ? "ad" : "organic" } }).catch(() => {});
    await guard.kvCommand(cfg, ["LPUSH", "ttb:log", JSON.stringify({ ts: Date.now(), ph: digits.slice(-4), turns: hist.length + 1, ad: !!adLead, known: !!known, at: justBooked })]).catch(() => {});
    await guard.kvCommand(cfg, ["LTRIM", "ttb:log", "0", "999"]).catch(() => {});
    try { await require("./_abtest.js").note(cfg, digits, "booked"); } catch (e) {}
  }
  // Cancellation works even when the lead JSON came without a name.
  if (out.lead && out.lead.cancel === true) {
    try { await cancelAppt(cfg, digits, (out.lead && out.lead.name) || profileName || ""); } catch (e) {}
  }

  // 🚨 Medical urgency the model flagged → wake the care team immediately.
  // One alert per patient per 2h so a long worried chat can't spam the team.
  //
  // Two cases no longer wait on the model (owner, 7 Dec, "cheyyi"). On Sunday
  // 6 Dec a patient of ours wrote that his face had swollen and was burning
  // after the medicines; he asked five times for somebody to call, the agent
  // told him five times "team ki alert chesanu", and nobody wrote to him — we
  // cannot even tell whether the alert went. A reaction after a treatment or
  // a medicine is urgent by code, and so is any reply that tells the patient
  // the team has been told: a promise like that has to be true.
  if (!out.urgent) { const why = urgentReason(text, out.reply); if (why) { out.urgent = why; console.log("wa: urgent by rule", digits.slice(-4)); } }
  if (out.urgent) {
    try {
      let go = true;
      if (cfg) {
        const nx = await guard.kvCommand(cfg, ["SET", `ntf:urg:${digits}`, "1", "NX", "EX", "7200"]).catch(() => ({}));
        go = !!(nx && nx.result);
      }
      if (go) {
        // The doctors too: a reaction is theirs to judge (owner, 7 Dec).
        let doctors = [];
        try {
          const ur = await guard.kvCommand(cfg, ["HGETALL", "staff:users"]);
          doctors = Object.entries(guard.hashOf(ur && ur.result) || {}).filter(([, v]) => { try { const u = JSON.parse(v); return u && !u.off && u.role === "doctor"; } catch (e) { return false; } }).map(([ph]) => ph);
        } catch (e) {}
        const team = Array.from(new Set(
          String(process.env.LEAD_NOTIFY_PHONES || "9989325777,9949134666").split(",")
            .concat(guard.ownerPhones()).concat(doctors)
            .map((x) => x.replace(/\D/g, "").slice(-10)).filter((x) => x.length === 10)));
        const who = (out.lead && out.lead.name) || profileName || "Patient";
        try {
          const push = require("./_push.js");
          if (push.enabled()) await push.notifyCap(cfg, "leads.view", {
            title: `🚨 Urgent — ${who}`,
            body: `${String(out.urgent).slice(0, 120)} · ${digits}`,
            tab: "leads", urgent: true, data: { kind: "urgent", phone: digits },
          });
        } catch (e) { console.error("push: urgent", e && e.message); }
        const body = `🚨 *URGENT — patient ki ventane call cheyandi!*\n\n👤 ${who}\n📱 ${digits}\n⚠️ ${String(out.urgent).slice(0, 200)}\n\n💬 "${String(text).slice(0, 160)}"\n\nAgent vaalliki clinic number ichhindi — kaani mana nunchi call vellite better 🙏`;
        // Never held back by the daily alert cap: this one is a person in trouble.
        let reached = 0;
        for (const to of team) { if (await notify.teamSend(cfg, to, body, { urgent: true }).catch(() => false)) reached++; }
        console.log("wa: urgent alert", digits.slice(-4), `${reached}/${team.length} reached`);
        if (!reached) console.error("wa: urgent alert reached NOBODY", digits.slice(-4));
      }
    } catch (e) { console.error("wa: urgent alert", e && e.message); }
  }
  if (cfg && isMeta && paymentClaim(text, out.reply)) {
    try {
      const nx = await guard.kvCommand(cfg, ["SET", `ntf:paid:${digits}`, "1", "NX", "EX", "21600"]).catch(() => ({}));
      if (nx && nx.result) {
        const who = (out.lead && out.lead.name) || profileName || "Patient";
        const body = `💰 *Payment chesamu antunnaru*\n\n👤 ${who} (${digits})\n💬 "${String(text || "").slice(0, 160)}"\n\nBank / UPI lo vachindo ledo chusi confirm cheyandi. Photo pampi unte app lo Chats → ee number lo chudochu. Dabbu vachinatlu system verify cheyyaledu.`;
        let reached = 0;
        for (const to of guard.ownerPhones()) { if (await notify.teamSend(cfg, to, body, { urgent: true }).catch(() => false)) reached++; }
        console.log("wa: payment claim alert", digits.slice(-4), reached);
      }
    } catch (e) { console.error("wa: payment alert", e && e.message); }
  }
  slow("before send");
  // The last look, right before it goes. The two checks above run before the
  // price block and the booking writes, which take a second or more, and on
  // 30 Nov "Back side velipothundhi", "Hair" and "Wednesday vasthanu" each
  // landed in that gap — 1.6, 3.8 and 2.2 seconds before a reply that then
  // went out anyway, followed by a second one. Whatever was booked above is
  // kept; only the words wait for the newer message's reply.
  if (isMeta && cfg && loggedAt && !imageId && !videoId && !docId) {
    const newer = audioId ? await newerVoice(cfg, digits, loggedAt) : (!!text && await overtaken(cfg, digits, loggedAt));
    if (newer) {
      console.log("wa: reply dropped at the door — the patient wrote again", digits.slice(-4));
      return res.status(200).json({ ok: true, merged: true, overtaken: true });
    }
  }
  if (cfg) {
    hist.push({ u: text, a: out.reply });
    await saveHistory(cfg, histKey, hist);
  }
  await logOut(out.reply);

  if (isMeta) {
    // How long they waited, for the weekly (fast turns and full ones apart).
    if (cfg) {
      await guard.kvCommand(cfg, ["LPUSH", "wa:lat", JSON.stringify({ ts: Date.now(), ms: Date.now() - t0, fast })]).catch(() => {});
      await guard.kvCommand(cfg, ["LTRIM", "wa:lat", "0", "1999"]).catch(() => {});
    }
    // Voice note in → voice note out; and whoever asked to listen (text still follows as the readable copy).
    if (speak) {
      try {
        const mp3 = await synthesizeVoice(voiceScript || stripForTts(out.reply).slice(0, 350), cfg);
        if (mp3) await sendCloudVoice(cloud.phoneNumberId, cloud.to, mp3);
      } catch (e) { console.error("wa: voice reply error", e && e.message); }
    }
    // The AI's tappable slot list or choice buttons ride along with the reply.
    // A first reply with neither gets the quick menu. Until 9 Nov the quick
    // menu won on every first reply, so the opener's Skin / Hair / Book Now
    // buttons (and a first-turn slot list) would never have reached the phone.
    if (Array.isArray(out.slots) && out.slots.length) await sendCloudSlotList(cloud.phoneNumberId, cloud.to, out.reply, out.slots);
    else if (Array.isArray(out.buttons) && out.buttons.length) await sendCloudDynButtons(cloud.phoneNumberId, cloud.to, out.reply, out.buttons);
    else if (firstTurn && !imageId) await sendCloudButtons(cloud.phoneNumberId, cloud.to, out.reply);
    else await sendCloud(cloud.phoneNumberId, cloud.to, out.reply);
    // Fresh booking + UPI configured → optional advance ask (cuts no-shows).
    // Off until UPI_VPA env is set; amount via ADVANCE_AMOUNT (default 200).
    // With Razorpay set up the link locks the slot by itself when it is paid
    // (pay-hook); the UPI text below is the fallback that needs a "PAID" reply.
    let advLink = null;
    if (justBooked && Number(process.env.ADVANCE_AMOUNT || 200) > 0 && require("./_pay.js").rzpOn()) {
      const amt = Number(process.env.ADVANCE_AMOUNT || 200);
      advLink = await require("./_pay.js").advanceLink(cfg, { phone: digits, name: (out.lead && out.lead.name) || profileName, at: justBooked, amount: amt }).catch(() => null);
      if (advLink) {
        await sendCloud(cloud.phoneNumberId, cloud.to,
          `💳 *Slot lock cheyalante (optional):*\n₹${amt} advance — mee visit bill lo adjust avutundi 👍\n\n👉 ${advLink}\n(GPay / PhonePe / card — 1 nimisham)\n\nPay ayina ventane mee slot automatic ga CONFIRM avutundi ✅`);
        if (cfg && hist.length) {
          hist[hist.length - 1].a += "\n[Advance payment link pampanu — pay chesthe slot automatic ga confirm avutundi ani cheppu; PAID ani adagakkarledu]";
          await saveHistory(cfg, histKey, hist);
        }
      }
    }
    if (justBooked && !advLink && process.env.UPI_VPA && Number(process.env.ADVANCE_AMOUNT || 200) > 0) {
      const amt = Number(process.env.ADVANCE_AMOUNT || 200);
      const vpa = process.env.UPI_VPA.trim();
      const payee = encodeURIComponent(process.env.UPI_PAYEE || "DermaLuxe by Medicare");
      await sendCloud(cloud.phoneNumberId, cloud.to,
        `💳 *Slot lock cheyalante (optional):*\n₹${amt} advance pay cheyochu — mee visit bill lo adjust avutundi 👍\n\n📲 UPI ID: *${vpa}*\n(GPay / PhonePe / Paytm)\nupi://pay?pa=${encodeURIComponent(vpa)}&pn=${payee}&am=${amt}&cu=INR&tn=DermaLuxe%20advance\n\nPay ayyaka *PAID* ani reply cheyandi ✅`);
      if (cfg && hist.length) {
        hist[hist.length - 1].a += "\n[Booking advance UPI request pampanu — patient PAID ante thank + team verify chestaru ani cheppu]";
        await saveHistory(cfg, histKey, hist);
      }
    }
    // Map pin when the patient asked where we are (Claude flag or keyword).
    if (out.send_location === true || LOCATION_ASK.test(text)) {
      await sendCloudLocation(cloud.phoneNumberId, cloud.to);
    }
    // Before/after proof used to go out here. NMC 8.1(v) forbids displaying
    // "before and after" photographs for promotion, and 6.2 says the patient's
    // consent does not make it permissible, so nothing is sent. The agent is
    // told (in _facts.js) to answer the question honestly in words instead.
    //
    // The patient hesitated: the doctor's card with her qualifications, once a week.
    if (cfg && (out.trust === true || trust.hesitant(text)) && !imageId) {
      try {
        const base = `https://${String(req.headers["x-forwarded-host"] || req.headers.host || "www.dermaluxe.ai")}`;
        const want = (out.qual && out.qual.problem) || (out.lead && out.lead.concern) || (profile && profile.concern) || adLead || "";
        const tp = await trust.send(cfg, digits, { concern: want });
        if (tp.sent && hist.length) {
          hist[hist.length - 1].a += "\n[Doctor card pampanu — malli describe cheyyaku, slot question meeda focus]";
          await saveHistory(cfg, histKey, hist);
        }
      } catch (e) { console.error("wa: trust pack", e && e.message); }
    }
    // Academy enquiry → course catalog PDF (once per number).
    if (acad !== "student") { try { await maybeSendCatalog(cfg, cloud, out, text); } catch (e) { console.error("wa: catalog send", e && e.message); } }
    // Enrolled student wrote to us → hand over any material we could not deliver earlier.
    try { await flushPendingMaterial(cfg, cloud); } catch (e) { console.error("wa: pending", e && e.message); }
    return res.status(200).json({ ok: true });
  }
  return twiml(res, out.reply);
};
module.exports.deskSaid = deskSaid;
module.exports.confirmAppt = confirmAppt;
module.exports.askClaude = askClaude;
module.exports.recordRating = recordRating;
module.exports.nowIstCtx = nowIstCtx;
module.exports.recordStatuses = recordStatuses;
module.exports.urgentReason = urgentReason;
module.exports.paymentClaim = paymentClaim;
module.exports.soonestToday = soonestToday;
module.exports.apptCtx = apptCtx;
