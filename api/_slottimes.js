// Times the clinic does not offer. The doctor sits in one-hour slots, 10 AM to
// 2 PM and 5 to 9 PM (owner, 3 Dec), and the brief says so — yet from 7 to 11
// Dec about ten replies offered "4 PM", "5:30" or "6:30". Asked is not the
// same as done, so the reply is checked in code: a sentence that offers such a
// time is taken out and the real hours are said instead. A time the patient
// named, or one already on their appointment, is left alone.
const TIME = /(?<![\d:.,₹])(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?![\d:])/gi;
const OFFER = /slots?\b|select|choose|convenient|\bleda\b|\bor\b|\/|cheppandi|pettestanu|block|free\b|available|set ayye|\?|స్లాట్|లేదా/i;
const NOT_OFFER = /\bcall\b|undavu|\bledu\b|kudaradu|not available|\bclosed\b|కాల్/i;

// "5:30", "4 pm" … as compact keys, so "5.30" typed by a patient still counts.
function keys(s) {
  const out = new Set();
  for (const m of String(s || "").replace(/(\d)\.(\d\d)/g, "$1:$2").matchAll(TIME)) {
    if (m[2] || m[3]) out.add(`${Number(m[1])}:${m[2] || "00"}`);
  }
  return out;
}
function badIn(sentence, known) {
  for (const m of sentence.matchAll(TIME)) {
    const h = Number(m[1]), min = m[2] || "00", mer = String(m[3] || "").toLowerCase().replace(/\./g, "");
    if (!m[2] && !m[3]) continue;
    if (h < 1 || h > 12 || known.has(`${h}:${min}`)) continue;
    if (min !== "00") return true;
    if (mer === "pm" && h >= 2 && h <= 4) return true;
  }
  return false;
}

const HOURS = {
  te: "క్లినిక్ స్లాట్స్: ఉదయం 10 – 2, సాయంత్రం 5 – 9.",
  en: "Clinic slots are 10 AM – 2 PM and 5 – 9 PM.",
  tl: "Clinic slots: udayam 10 AM – 2 PM, saayantram 5 – 9 PM.",
};
const ASK = { te: " మీకు ఏ టైమ్ కుదురుతుంది?", en: " Which time suits you?", tl: " Meeku e time convenient?" };

function fix(reply, knownText) {
  const text = String(reply || "");
  const known = keys(knownText);
  let cut = 0;
  const lines = text.split("\n").map((line) => {
    // a full stop inside "p.m." or "5.30" does not end a sentence
    const parts = line.split(/(?<=[.!?])\s+(?=[A-Z"*ఀ-౿])/);
    const kept = parts.filter((p) => !(OFFER.test(p) && !NOT_OFFER.test(p) && badIn(p, known)));
    cut += parts.length - kept.length;
    return parts.length === kept.length ? line : kept.join(" ");
  });
  if (!cut) return { reply: text, cut };
  let out = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const lang = /[ఀ-౿]/.test(text) ? "te" : /\b(andi|meeku|mee|ki|ivala|repu)\b/i.test(text) ? "tl" : "en";
  out = `${out}${out ? "\n\n" : ""}${HOURS[lang]}${/\?/.test(out) ? "" : ASK[lang]}`;
  return { reply: out, cut };
}

// The tap list gets the same rule: a label for a time we do not sit is dropped.
function fixSlots(slots) {
  if (!Array.isArray(slots)) return slots;
  return slots.filter((s) => !badIn(String(s), new Set()));
}

module.exports = { fix, fixSlots };
