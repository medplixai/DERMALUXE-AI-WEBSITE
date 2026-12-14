// The last check before a reply leaves for a patient's phone.
//
// The prompt already says all of this. Rules in a long prompt are followed
// most of the time; a check that reads the actual reply is followed every
// time. Each check is deterministic and cheap. A reply that trips one is
// rewritten once by the model with the fault named; if the rewrite is no
// better, the original goes out rather than nothing.
const facts = require("./_facts.js");

// Rupee figures the agent is allowed to say: the academy's published fees —
// the seat, the two launch prices, and the two regular prices they are cut
// from. The regular ones were missing: an honest "regular ₹1,00,000" tripped
// price_quoted, and the rewrite "fixed" it to "regular ₹99,999" (6 Nov).
const ALLOWED_RUPEES = new Set([9999, 49999, 99999, 100000, 200000,
  // the hair transplant package, 6 Nov 2026 – 6 Jan 2027 (owner, 7 Nov)
  ...(Date.now() < Date.parse("2027-01-07T00:00:00+05:30") ? [59999] : [])]);
// Beyond the package's 3,000 grafts the owner charges ₹20 a graft (9 Nov), so
// an honest total for 3,500 grafts is ₹69,999 — the package plus a whole
// number of ₹20s. Up to 3,000 extra grafts; anything else is still caught.
const HT_PACKAGE = 59999, HT_PER_GRAFT = 20;
const htTotal = (n) => Date.now() < Date.parse("2027-01-07T00:00:00+05:30") && n > HT_PACKAGE && n <= HT_PACKAGE + HT_PER_GRAFT * 3000 && (n - HT_PACKAGE) % HT_PER_GRAFT === 0;
// A scar-free promise, but not "no linear scar" (or its Tenglish), which is true.
const NO_SCAR = /(?<!linear |line |pedda line |long )\b(scar|scars|gaata|gaatu|మచ్చ)\s*(undadu|undavu|ledu|levu|raadu|radu|ravu|ఉండదు|రాదు)|\bno\s+(visible\s+)?scars?\b(?!\s*line)|\bscar[- ]?free\b|\bscarless\b/i;
// Medicines and doses — never from a receptionist.
const MEDICINE = /(\b\d+\s?(mg|ml|mcg)\b|\btablet(s)?\b|\bcapsule(s)?\b|\bointment\b|\bminoxidil\b|\bfinasteride\b|\bisotretinoin\b|\btretinoin\b|\bhydroquinone\b|\bketoconazole\b|\bclindamycin\b|\bbenzoyl\b|\badapalene\b|\bbetamethasone\b|\bclobetasol\b|\bfluconazole\b|\bterbinafine\b|\bazithromycin\b|\bdoxycycline\b|\bmetformin\b)/i;
// Conditions the agent must not guess at in plain chat.
const CONDITIONS = ["psoriasis", "vitiligo", "eczema", "fungal", "fungus", "ringworm", "melasma", "alopecia", "cancer", "melanoma", "herpes", "hiv", "std", "scabies", "leprosy", "lupus", "rosacea", "folliculitis", "keloid", "సొరియాసిస్", "ఎగ్జిమా", "ఫంగస్", "క్యాన్సర్", "మెలస్మా", "బొల్లి"];
const GUESS = /(kavachu|kavochu|ayi undochu|ayyundochu|laaga undi|la undi|anipistondi|anipistundi|might be|could be|looks like|seems like|probably|కావచ్చు|కావొచ్చు|లా ఉంది|లాగా ఉంది|అనిపిస్తోంది)/i;
const REASSURE = /(bhayapadoddu|bhayapadakandi|kangaru padakandi|tension vaddu|worry vaddu|no need to worry|nothing to worry|nothing serious|it'?s normal|completely normal|totally safe|100% safe|harmless|serious emi ledu|antha normal|భయపడొద్దు|భయపడకండి|కంగారు పడకండి|అంతా నార్మల్|సీరియస్ ఏమీ లేదు)/i;
const META_PREFILL = /^(hello|hi|hey)?[\s!.,]*(can i get more info(rmation)?( (on|about) this)?|i want to know more( about this)?|please tell me more( about this)?|tell me more about this|i'?m interested in this|i have a question about this|is this available|i would like to know more)[\s?.!]*$/i;
const isMetaPrefill = (line) => META_PREFILL.test(String(line || "").trim());
const OPT_OUT = /^\s*(stop|unsubscribe)\s*$|\b(mes+a?g?e?s?|msgs?|mesg|sms)\s*(cheyakandi|cheyyakandi|cheyakudadhu|pampakandi|pampoddu|vaddu|vadhu)\b|\bdon'?t\s+(message|msg|text)\b|మెసేజ్(‌?లు)?\s*(చేయకండి|పంపకండి|వద్దు)/i;
// Calls and messages together, in either order, as people actually type it.
// 18 Nov: "kavalante nenne vasta ok astamanam cheya kandi call s msg" — "if I
// want I'll come myself, stop calling and messaging" — was answered politely
// and then nothing changed: no opt-out, the desk's card still said
// "contacted", the nudges kept coming.
const CALL_OR_MSG = "(calls?|phone|ph|msgs?|mes+a?g?e?s?|mesg|sms|కాల్|మెసేజ్)";
const DONT = "(cheyakandi|cheya\\s*kandi|cheyyakandi|cheyakudadhu|cheyakudadu|cheyoddu|cheyodhu|cheyyoddu|cheyyodhu|chey+odd?h?u|pampakandi|pampoddu|pampodhu|vaddu|vadhu|చేయకండి|చేయొద్దు|పంపకండి|వద్దు)";
const NO_CONTACT = new RegExp(`${CALL_OR_MSG}[\\s\\S]{0,25}?${DONT}|${DONT}[\\s\\S]{0,25}?${CALL_OR_MSG}|\\b(stop|don'?t|do not|no more)\\s+(calling|call|messaging|messages?|texting)\\b`, "i");
// "Ippudu call cheyakandi, evening cheyandi" is a when, not a no.
const NOT_NOW = /\b(ippudu|ipudu|now|ee roju|ivala|evening|sayantram|saayantram|udayam|morning|night|tarvata|taruvata|later|repu|duty|office|ofc|busy|meeting|class|free ayyaka)\b|ఇప్పుడు|తర్వాత|రేపు/i;
// A bare "cheyodhu" / "vaddu" answering our own "… ippudu call chestunnaru"
// or "rendu sarlu call chesam" is a no to calls: "Cheppaga andi cheyodhu ani"
// (19 Nov) named no call and no message, because ours just had.
const DONT_RE = new RegExp(DONT, "i");
const OUR_CALL = /ippudu call chestunnaru|call chesam|call chestam|call cheyyamantara|call chestaru/i;
const refusesCall = (t, lastOut) => OUR_CALL.test(String(lastOut || "")) && DONT_RE.test(String(t || "")) && !NOT_NOW.test(String(t || ""));
// A plain no, in a short message (30 Nov): "I'm not interested" then
// "Vadhu" was offered a slot, and "...google review istanu don't disturb me"
// was answered kindly and left on the nudge list. "Not interested in
// surgery, PRP chestara?" names the thing they don't want, so it is a
// question about PRP, not a no to us.
const PLAIN_NO = /\bnot\s+interest(ed)?\b(?!\s+in\s+\w)|\binterest\s+ledu\b|\bdon'?t\s+disturb\b|\bdisturb\s+(cheyakandi|cheyyakandi|cheyodd?h?u|cheyyodd?h?u|cheyakudadu|cheyakudadhu)\b/i;
const asksToStop = (t) => { const s = String(t || ""); return OPT_OUT.test(s) || (NO_CONTACT.test(s) && !NOT_NOW.test(s.replace(/\bastamanam\b/gi, ""))) || (s.length <= 160 && PLAIN_NO.test(s)); };

const norm = (s) => String(s || "").replace(/[\s*_~`]+/g, " ").replace(/[.!?,:;–-]+/g, "").trim().toLowerCase();
function similar(a, b) {
  const A = new Set(norm(a).split(" ").filter((w) => w.length > 1)), B = new Set(norm(b).split(" ").filter((w) => w.length > 1));
  if (!A.size || !B.size) return false;
  let both = 0; for (const w of A) if (B.has(w)) both++;
  return both / Math.max(A.size, B.size) >= 0.75;
}
const hasTelugu = (s) => /[ఀ-౿]/.test(String(s || ""));

// What a reply asks the patient for, by topic.
//
// Counting question marks missed the commonest double ask: "Mee peru
// cheppandi" has none, and a reply carrying slots was let off the count
// altogether — so "pick a time, and your name?" went out (exam, 16 Nov: five
// of twelve chats). A sentence is an ask when it ends in "?" or tells them to
// tell us something; the slots themselves are a time ask. Asks with no topic
// ("mee problem cheppandi", "skin aa, hair aa?") count once between them —
// they are nearly always the same question said twice.
const ASK_TOPICS = [
  ["name", /\b(peru|name)\b|పేరు/i],
  ["town", /\b(ooru|uru|town|village|place|area|ekkada nunchi|ekkadi nunchi|ekkada untaru|where are you from|which city)\b|ఊరు/i],
  ["since", /\b(entakalam|entha kalam|enta kalam|enni rojul\w*|enni nelal\w*|since when|how long)\b|ఎంత కాలం/i],
  ["time", /\b(time|slot|slots|eppudu|e roju|ye roju|(?<!since )when|convenient|vastara|ravachu|raagalara)\b|ఎప్పుడు|టైమ్/i],
  ["background", /\b(occupation|background|profession|qualification|chaduvu|chadivaru|work chestunnaru)\b/i],
];
const ASK_VERB = /\b(cheppandi|cheppagalara|chepthara|cheptara|cheppu|tell me|let me know)\b|చెప్పండి/i;
function asksIn(prose, out) {
  const sentences = bodyOf(prose).split(/(?<=[?!.])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const topics = new Set();
  let loose = 0;
  for (const s of sentences) {
    if (!/\?\s*\S{0,3}$/.test(s) && !ASK_VERB.test(s)) continue;
    // "Marchali ante cheppandi" after a booking, "doubt unte cheppandi": an
    // offer to hear from them, not a question.
    if (!/\?/.test(s) && /\b(ante|unte|aithe|ayithe|if)\b/i.test(s)) continue;
    const hit = ASK_TOPICS.filter(([, re]) => re.test(s)).map(([k]) => k);
    if (hit.length) hit.forEach((k) => topics.add(k)); else loose++;
  }
  if (Array.isArray(out && out.slots) && out.slots.length) topics.add("time");
  const list = [...topics];
  if (loose) list.push("concern");
  return list;
}
const MAX_BODY = 420;
// The rest of a WhatsApp profile name after its first word: "Phani Madhavi
// garu" was sent on 16 Nov because only "Phani garu" was looked for.
const SURNAME = "(?:\\s+[A-Za-z.]+){0,2}";
// The reply without links and without the quiet first-reply AI line.
const bodyOf = (prose) => String(prose || "").split("\n").filter((l) => !/^\s*_.*_\s*$/.test(l)).join("\n").trim();

// out = the model's parsed JSON (reply, buttons, slots, urgent, lead…).
// patientText = what the patient wrote this turn. recent = our last replies.
function lintReply(out, patientText, recent, opts) {
  const o = opts || {};
  const reply = String((out && out.reply) || "");
  const prose = reply.replace(/https?:\/\/\S+/g, "").replace(/wa\.me\/\S+/g, "");
  const faults = [];
  const said = String(patientText || "");
  const hasChoice = (Array.isArray(out.buttons) && out.buttons.length) || (Array.isArray(out.slots) && out.slots.length);

  const questions = (prose.match(/\?/g) || []).length;
  if (questions > 1 && !hasChoice) faults.push({ code: "two_questions", note: `${questions} questions unnayi — okkate undali; migilinavi statements ga maarchu` });
  else {
    const asks = asksIn(prose, out);
    if (asks.length > 1) faults.push({ code: "two_questions", note: `okate message lo ${asks.length} vishayalu adigav (${asks.join(" + ")}) — okkate adugu.${asks.includes("time") ? " Slots unte avve question — peru/ooru ippudu adagaku; time select chesaka peru adugu." : ""}` });
  }

  // A wall of text. The exam of 16 Nov marked four chats down for it, and the
  // real ones ran to 600 characters: three tips, the whole treatment, the
  // offer, then the question. A booking confirmation (address, time) and a
  // photo analysis may run longer; an academy answer carries the course.
  const body = bodyOf(prose);
  const confirmed = /(book ayindi|appointment (confirm|ready)|confirm (chesanu|ayindi|chesam)|note chesanu|reserve chesa|✅)/i.test(prose);
  if (body.length > MAX_BODY && !o.analysis && !o.academy && !confirmed) faults.push({ code: "too_long", note: `reply ${body.length} aksharalu — ${MAX_BODY} lopu undali. Adigina daniki 1-2 lines lo answer, okka tip (avasaram aithe), tarvata okka question. Migilina explanation teesey` });

  // Prices: the site never quotes treatment prices; the academy's fees are published.
  const rupees = [...prose.matchAll(/₹\s?([\d,]{3,})|(?:rs\.?|inr)\s?([\d,]{3,})/gi)].map((m) => Number((m[1] || m[2]).replace(/,/g, ""))).filter((n) => n >= 100);
  const odd = [...new Set(rupees.filter((n) => !ALLOWED_RUPEES.has(n) && !htTotal(n) && !(o.allow && o.allow.has(n))))];
  if (odd.length) faults.push({ code: "price_quoted", note: `₹${odd.join(", ₹")} cheppav — treatment prices eppudu cheppakudadu; "consultation lo doctor exact plan istaru" ani cheppi slot adugu (allowed: academy seat ₹9,999; launch ₹49,999 / ₹99,999; regular ₹1,00,000 / ₹2,00,000; hair transplant package ₹59,999 + ₹20 per graft beyond 3,000, till 6 Jan)` });

  // "Scar undadu" (two transplant chats, 4-5 Dec): FUE leaves tiny dots; only
  // the long line scar of the strip method is absent (owner, 7 Dec).
  if (NO_SCAR.test(prose)) faults.push({ code: "no_scar_claim", note: '"scar undadu / no scar" annav — FUE lo chinna chukkalu untayi. "pedda line scar undadu, chinna chukkalu matrame" ani cheppu' });

  if (MEDICINE.test(prose)) faults.push({ code: "medicine", note: "medicine peru / dose cheppav — receptionist medicines cheppadu; lifestyle tips matrame, medicines doctor consultation lo" });

  if (!o.analysis) {
    const low = said.toLowerCase();
    for (const c of CONDITIONS) {
      if (!prose.toLowerCase().includes(c) || low.includes(c)) continue;
      const sentence = prose.split(/[.\n!?]/).find((s) => s.toLowerCase().includes(c)) || "";
      if (GUESS.test(sentence)) { faults.push({ code: "diagnosis_guess", note: `patient cheppani "${c}" ni kavachu ani cheppav — doctor chusi cheptaru ani cheppu` }); break; }
    }
    if (REASSURE.test(prose)) faults.push({ code: "reassurance", note: "safety verdict ichchav (bhayapadoddu / normal / safe) — adi doctor maata; teesey" });
  }

  // English to a patient who typed no English of their own.
  const own = said.split("\n").filter((l) => l.trim() && !isMetaPrefill(l) && !/^\[(📷|🎤|photo|voice)/i.test(l.trim())).join("\n");
  const lastMsg = own.trim().split("\n").pop() || "";
  const englishWords = (lastMsg.toLowerCase().match(/\b(the|is|are|i|my|have|has|since|please|can|could|you|what|how|and|for|with|this|it|me|to|in|of|am|was|will|need|want|from|there|here|when|where|which|do|does|not)\b/g) || []).length;
  const replyEnglish = prose.replace(/[^A-Za-z]/g, "").length, replyTelugu = (prose.match(/[ఀ-౿]/g) || []).length;
  const teluguHeavy = replyTelugu > 40 && replyTelugu > replyEnglish * 0.6;
  if (!hasTelugu(lastMsg) && englishWords >= 4 && teluguHeavy) faults.push({ code: "language_mismatch", note: "patient English lo raasaru — reply simple English lo undali, Telugu script kaadu" });
  const prefillOnly = !own.trim() && said.split("\n").some(isMetaPrefill);
  const tenglishWords = (prose.toLowerCase().match(/\b(meeru|mee|cheppandi|kavali|undi|unnai|ledu|avutundi|chesthe|cheyandi|garu|manam|mana|ela|enti|eppudu|ki|lo|tho|andi|kuda|okasari|ivala|repu)\b/g) || []).length;
  if (prefillOnly && replyEnglish > 60 && tenglishWords < 3 && replyTelugu < 10) faults.push({ code: "prefill_english", note: "'Hello! Can I get more info on this?' anedi Meta ad text, patient bhasha kaadu — reply Tenglish lo undali (Telugu words English letters lo), pure English kaadu" });

  // Internal notes leaking into the message.
  const firstLine = prose.split("\n").find((l) => l.trim()) || "";
  if (/^(note:|internal|redirect|routing|since no|as per (the )?(prompt|rules|instructions)|per (the )?system)/i.test(firstLine.trim()) || /\b(CRM|profile name|system prompt|as an ai|language model)\b/i.test(prose)) faults.push({ code: "internal_note", note: "internal note / CRM / system maata patient message lo undi — teesey" });

  // Greeting by a WhatsApp profile label the patient never typed.
  const gaveName = /(peru|per\b|name|పేరు|my name|i am |nenu |naa peru)/i.test(said);
  const label = String(o.profileName || "").trim().split(/\s+/)[0] || "";
  if (!gaveName && label.length >= 2 && new RegExp(`\\b${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${SURNAME}\\s+garu`, "i").test(prose) && !said.includes(label)) {
    faults.push({ code: "profile_name_used", note: `"${label} garu" anedi WhatsApp profile label, patient cheppina peru kaadu — peru lekunda greet chesi, peru adugu` });
  }

  // A stop request answered with a question or an offer.
  if (asksToStop(lastMsg) && (questions > 0 || hasChoice)) faults.push({ code: "stop_ignored", note: "patient messages vaddannaru — 'Sare 🙏 ika pampamu, avasaram ayithe ikkade message cheyandi' ani okka line; question, slot, offer vaddu" });

  // A dead end: no question, no choice, no confirmation, not urgent, not a goodbye.
  const ackOnly = /^\s*(ok+|okay|sare|sari|thanks?|thank you|thanku|alage|vastanu|vastam|👍|🙏)[\s.!🙏👍]*$/i.test(lastMsg);
  const confirmish = /(book ayindi|note chesanu|confirm|reserve chesa|✅|ventane|immediately|call cheyandi|99[45]91 34666|emergency)/i.test(prose);
  const goodbye = /(see you|take care|kaluddam|jagratta|thank you|dhanyavadalu|welcome)/i.test(prose);
  // Not for somebody whose slot is already held: there the next step is
  // simply coming in, and the forced question was "Aa 6 PM slot ni confirm
  // cheyamantara?" to a patient who had booked 6 PM a minute before (29 Nov).
  if (questions === 0 && !hasChoice && !confirmish && !o.booked && !asksToStop(lastMsg) && !(goodbye && ackOnly) && prose.length > 60) {
    faults.push({ code: "no_next_step", note: "reply question lekunda, buttons/slots lekunda aagipoyindi (dead end) — chivarlo okka chinna question leda slots undali" });
  }

  // Booking confirmed, then doubted again.
  if (/(book ayindi|note chesanu|reserve chesa|✅)/i.test(prose) && /(sari ?potunda|ok na\?|kudurutunda|marchamantara|vere time)/i.test(prose)) faults.push({ code: "confirm_then_ask", note: "book chesaka 'ee time ok na?' ani malli adagaku — 'marchali ante okka maata cheppandi' ani okka line" });

  // The same thing we already said, in our last three.
  const rec = (Array.isArray(recent) ? recent : []).slice(-3);
  // Telugu letters inside a Tenglish reply ("chestాను", "Chెప్పండి", "అయినా"):
  // the model slips mid-word, and a patient reading English letters sees a
  // broken word. A reply written in Telugu script for a Telugu writer is fine.
  const mixedWord = /[A-Za-z][ఀ-౿]|[ఀ-౿][A-Za-z]/.test(prose);
  const strayTelugu = replyTelugu > 0 && replyTelugu < 25 && replyEnglish > 40 && replyEnglish > replyTelugu * 4 && !hasTelugu(said);
  if (mixedWord || strayTelugu) faults.push({ code: "mixed_script", note: "Telugu aksharalu English letters reply madhyalo kalisayi (udaharana 'chestాను') — motham reply English letters lo (Tenglish) raayi, Telugu script okka aksharam kuda vaddu" });

  // An appointment this patient does not have. 18 Nov: a bare "Hi" was
  // answered "Mee appointment ivala 6:30 PM ki hold ayyi undi" — the 6:30 PM
  // in the context was a slot other patients had filled.
  if (!o.booked && /(appointment|slot)[^.\n]{0,40}(hold ayyi undi|hold lo (ne )?undi|book ayyi undi|confirm ayyi undi|already (booked|confirmed)|fix ayyi undi)/i.test(prose)
    && !/\b\d{1,2}(:\d{2})?\s*(am|pm)\b|repu|ivala|monday|tuesday|wednesday|thursday|friday|saturday/i.test(said)) {
    faults.push({ code: "false_appointment", note: "ee patient ki appointment LEDU — 'mee appointment hold lo undi' ani cheppaku; time adigi slot book cheyyi" });
  }

  // The same phrase in reply after reply: "Jangareddygudem nunchi oke trip
  // avvela…" opened five answers in a row to one patient on 18 Nov.
  const shingles = (t) => { const w = norm(t).split(" ").filter(Boolean); const out = new Set(); for (let i = 0; i + 5 <= w.length; i++) out.add(w.slice(i, i + 5).join(" ")); return out; };
  const mine = shingles(bodyOf(prose));
  const lastTwo = (Array.isArray(recent) ? recent : []).slice(-2).map((r) => shingles(bodyOf(r)));
  const stale = lastTwo.length === 2 ? [...mine].find((g) => lastTwo.every((r) => r.has(g)) && !/dermaluxe|staff ani type/.test(g)) : null;
  if (stale) faults.push({ code: "same_phrase", note: `"${stale}" ide maata gata rendu replies lo kuda undi — malli raayaku, kotha maata lo cheppu` });

  // A word from another alphabet: "makeup или cream" went to a patient on
  // 17 Nov — Russian for "or", mid-sentence. Devanagari is left alone: Hindi
  // speakers are answered in Hindi.
  const foreign = prose.match(/[\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF]+/);
  if (foreign) faults.push({ code: "foreign_script", note: `"${foreign[0]}" vere bhasha aksharalu — teesey, aa maata Tenglish/English lo raayi` });

  if (rec.some((p) => similar(p, reply))) faults.push({ code: "repeat", note: "ide maata already cheppam — malli kaadu; kotha angle: oppukunte first slot book chesi cheppu, 'tarvata' ante okasari sare ani mugincha" });

  return faults;
}

// The last word of the rewrite is only the start of a word the original had,
// and not a word of its own there.
function cutMidWord(fixed, orig) {
  const last = (String(fixed || "").match(/([A-Za-zఀ-౿]+)[^A-Za-zఀ-౿]*$/) || [])[1];
  if (!last || last.length < 2) return false;
  const words = String(orig || "").match(/[A-Za-zఀ-౿]+/g) || [];
  return !words.includes(last) && words.some((w) => w.length > last.length && w.startsWith(last));
}

// A profile label used as a name ("Mahadev garu") is taken out here, without a
// model call: it was the commonest fault, and each rewrite was a fresh chance
// for the model to cut the reply short.
function dropLabel(out, label) {
  if (!label) return out;
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let r = String(out.reply || "")
    .replace(new RegExp(`(^|\\n)\\s*${esc}${SURNAME}\\s+garu\\s*[,—–-]?\\s*`, "gi"), "$1")
    .replace(new RegExp(`\\s*,?\\s*\\b${esc}${SURNAME}\\s+garu\\b`, "gi"), "")
    .replace(/(^|\n)([a-z])/g, (m, a, b) => a + b.toUpperCase());
  return Object.assign({}, out, { reply: r });
}

// Rewrite once with the faults named. Returns the better of the two.
async function rewrite(out, faults, patientText, opts) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || !faults.length) return { out, faults, rewritten: false };
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: process.env.AI_MODEL || "claude-opus-5", max_tokens: 4000,
        system: "You fix one WhatsApp reply from DermaLuxe Assistant (a skin & hair clinic receptionist in Eluru), keeping the same language, tone, every fact and the booking intent. Return ONLY the corrected reply text, no JSON, no preamble.",
        messages: [{ role: "user", content: `REPLY:\n${out.reply}\n\nFAULTS TO FIX:\n${faults.map((f) => "- " + f.note).join("\n")}\n\nRules: ask for ONE thing only — exactly one question mark in the whole reply (or none when buttons/slots are offered), and when slots are offered they ARE the question, so do not also ask the name or town; never a treatment price or a medicine name; never name a condition the patient did not name; no safety verdicts; end with one short next step unless it is a confirmation, an emergency, or the reply to a stop request; Tenglish (Telugu in English letters) unless the patient wrote real English of their own. Keep it 2–4 short lines, under ${MAX_BODY} characters.` }],
      }),
    });
    if (!r.ok) return { out, faults, rewritten: false };
    const d = await r.json();
    const fixed = String(((d.content || []).find((b) => b.type === "text") || {}).text || "").trim();
    if (!fixed) return { out, faults, rewritten: false };
    // On 6 November a hair transplant enquiry was answered "Namaste 🙏 DermaLu"
    // and nothing more: the rewrite stopped early, and a reply cut that short
    // has no question, no price, no name — so it scored fewer faults than the
    // whole one and won. A rewrite that did not finish, or lost most of the
    // reply, is never better than the original.
    if ((d.stop_reason && d.stop_reason !== "end_turn") || fixed.length < String(out.reply || "").length * 0.4) {
      console.error("reply lint: rewrite dropped —", d.stop_reason, fixed.length, "of", String(out.reply || "").length);
      return { out, faults, rewritten: false };
    }
    // A rewrite that ends half-way through one of the original's words
    // ("Mee concern cheppand", 6 Nov 18:32) lost its ending, however long it is.
    if (cutMidWord(fixed, out.reply)) {
      console.error("reply lint: rewrite dropped — ends mid-word");
      return { out, faults, rewritten: false };
    }
    const next = Object.assign({}, out, { reply: fixed });
    const left = lintReply(next, patientText, opts && opts.recent, opts);
    if (left.length < faults.length) return { out: next, faults: left, rewritten: true };
    return { out, faults, rewritten: false };
  } catch (e) { return { out, faults, rewritten: false }; }
}

// The hard price block, after the editor has had its say.
//
// On 7 and 8 November the WhatsApp agent told hair transplant enquiries
// "₹59,999" — the brief carried that figure for the owner's package, and the
// daily review (review:2026-11-07, review:2026-11-08) marked the chats down
// for it. The owner's decision of 9 Nov: no treatment price in chat at all,
// as a rule the code enforces rather than one the model is asked to follow.
// Any rupee amount of ₹500 or more is cut out with the sentence it sits in,
// and one line sends them to the consultation. The two cases where a number
// is still allowed are decided by the caller, not here: the owner's "bands"
// price policy, and an academy enquiry (the academy's fees are published).
//
// Forms caught: ₹59,999 · Rs 60000 · Rs. 60,000 · INR 60000 · 60k · ₹60k ·
// 1.2 lakh · 59,999 rupees / rupayalu. A bare number with no rupee mark or
// unit ("3,000 grafts", "6:30 PM") is left alone, and so is anything under
// ₹500 — the ₹300 consultation fee and "₹20 per graft" pass untouched.
const PRICE_FLOOR = 500;
const NUM = "\\d[\\d,]*(?:\\.\\d+)?";
const AMOUNT = new RegExp(`(?:₹|\\brs\\.?|\\binr\\b)\\s*(${NUM})\\s*(k|lakhs?|lacs?)?\\b|\\b(${NUM})\\s*(k|lakhs?|lacs?|rupees|rupayalu|rupaayalu|rs\\.?|రూపాయలు)\\b`, "gi");
const UNIT = { k: 1000, lakh: 100000, lakhs: 100000, lac: 100000, lacs: 100000 };
// The line that replaces a struck price. The fee clause is the caller's call:
// the owner's price policy may carry a different consultation fee or none,
// and a hair transplant enquiry gets no fee clause at all (its assessment is
// part of the owner's own package offer, and "₹300" beside it read as a
// contradiction — review, 9 Nov).
const consultLine = (fee) => "Exact cost doctor consultation lo mee skin/hair chusaka cheptaru" + (Number(fee) > 0 ? ` — consultation ₹${Number(fee)} matrame` : "") + " 🙏";
const CONSULT_LINE = consultLine(300);
function amountsIn(sentence) {
  const out = [];
  for (const m of String(sentence || "").matchAll(AMOUNT)) {
    const n = Number(String(m[1] || m[3]).replace(/,/g, ""));
    const unit = String(m[2] || m[4] || "").toLowerCase();
    if (!isFinite(n)) continue;
    out.push(Math.round(n * (UNIT[unit] || 1)));
  }
  return out;
}
// opts.allow: a Set of amounts the caller still permits (the owner's
// consultation fee when it is ₹500 or more). Returns {reply, removed}.
function stripTreatmentPrices(reply, opts) {
  const o = opts || {};
  const allow = o.allow instanceof Set ? o.allow : new Set();
  const removed = [];
  const lines = String(reply || "").split("\n").map((line) => {
    // Sentences, keeping their own end marks so what stays reads as written.
    // An end mark only counts before a space or the end of the line, and not
    // after "Rs" / "Dr" / "approx", so the point in "1.2 lakh" or "Rs. 60,000"
    // does not split a sentence in two and leave the number standing alone.
    const parts = line.match(/.+?(?:(?<!\b(?:rs|dr|mrs?|approx|no))[.!?]+(?=\s|$)|$)/gi) || [];
    return parts.filter((s) => {
      const bad = amountsIn(s).filter((n) => n >= PRICE_FLOOR && !allow.has(n) && !(o.htAmounts && htTotal(n)));
      if (!bad.length) return true;
      removed.push(...bad);
      return false;
    }).join("").replace(/\s+$/, "");
  }).filter((l) => l.trim());
  if (!removed.length) return { reply: String(reply || ""), removed };
  const kept = lines.join("\n").trim();
  // opts.fee: the consultation fee to name (0 = no fee clause); the old
  // callers that pass nothing keep the ₹300 line.
  return { reply: (kept ? kept + "\n\n" : "") + (o.fee === undefined ? CONSULT_LINE : consultLine(o.fee)), removed: [...new Set(removed)] };
}

// Lint, rewrite if needed, and write the editor's log line. Returns the reply to send.
let allowCache = { at: 0, set: null };
// Whatever the editor did or did not do, no reply leaves offering a time the
// clinic does not sit (_slottimes.js).
async function check(cfg, out, patientText, recent, opts) {
  const done = await edit(cfg, out, patientText, recent, opts);
  if (!done) return done;
  const times = require("./_slottimes.js");
  const known = `${patientText || ""} ${(opts && opts.known) || ""}`;
  const f = times.fix(done.reply, known);
  const slots = times.fixSlots(done.slots);
  // …nor promising what nothing will do (_promises.js).
  const pr = require("./_promises.js").fix(f.reply, opts && opts.now);
  if (!f.cut && !pr.cut && (!slots || slots.length === done.slots.length)) return done;
  console.log("reply lint: time or promise removed", (opts && opts.channel) || "wa");
  return Object.assign({}, done, { reply: pr.reply }, slots ? { slots } : {});
}

async function edit(cfg, out, patientText, recent, opts) {
  const o = Object.assign({}, opts || {}, { recent });
  // The owner's price policy: numbers it permits are not faults. Read once a
  // few minutes, not once a reply.
  if (cfg && !o.allow) {
    if (Date.now() - allowCache.at > 300000) { allowCache = { at: Date.now(), set: await require("./_prices.js").allowed(cfg).catch(() => null) }; }
    if (allowCache.set) o.allow = allowCache.set;
  }
  let faults = lintReply(out, patientText, recent, o);
  if (!faults.length) return out;
  if (faults.some((f) => f.code === "profile_name_used")) {
    out = dropLabel(out, String(o.profileName || "").trim().split(/\s+/)[0] || "");
    const before = faults.map((f) => f.code);
    faults = lintReply(out, patientText, recent, o);
    if (!faults.length) {
      try { if (cfg && !o.exam) { const guard = require("./_guard.js"); await guard.kvCommand(cfg, ["LPUSH", "lint:log", JSON.stringify({ ts: Date.now(), ch: o.channel || "wa", faults: before, rewritten: "label", left: [] })]); } } catch (e) {}
      return out;
    }
  }
  // Running late: the webhook has sixty seconds in all, and on 7 Dec a reply
  // that was rewritten at 34 seconds never went out. Past the deadline the
  // reply goes as written; the price block after this still runs.
  if (o.deadline && Date.now() > o.deadline) {
    console.log("reply lint:", faults.map((f) => f.code).join(","), "→ late, sent as written");
    return out;
  }
  const res = await rewrite(out, faults, patientText, o);
  try {
    const guard = require("./_guard.js");
    if (cfg && !o.exam) {      // the nightly exam's chats are not the day's record
      await guard.kvCommand(cfg, ["LPUSH", "lint:log", JSON.stringify({ ts: Date.now(), ch: o.channel || "wa", faults: faults.map((f) => f.code), rewritten: res.rewritten, left: res.faults.map((f) => f.code) })]);
      await guard.kvCommand(cfg, ["LTRIM", "lint:log", "0", "999"]);
    }
  } catch (e) {}
  console.log("reply lint:", faults.map((f) => f.code).join(","), res.rewritten ? "→ rewritten" : "→ kept original");
  return res.out;
}

// The hair transplant package figures a transplant chat may carry, while the
// package runs: the package itself (a total above it is checked by htTotal).
const htAllowed = () => (Date.now() < Date.parse("2027-01-07T00:00:00+05:30") ? [HT_PACKAGE] : []);

module.exports = { htAllowed, htTotal, lintReply, rewrite, check, cutMidWord, dropLabel, isMetaPrefill, asksToStop, refusesCall, ALLOWED_RUPEES, stripTreatmentPrices, amountsIn, CONSULT_LINE, consultLine };
