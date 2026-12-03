// One goal for every lead (owner, 7 Nov 2026: "agent ki prathi lead ki goal
// pettu"). The agent gets it with every message, and the desk sees the same
// words on the lead card, so the chat and the call pull the same way.
//
// The goal comes from what is already known — what they asked about, how far
// away they are, what the desk heard on the phone, whether a slot is already
// booked, whether they have been a patient before — never from a guess. The
// next step is the one missing piece on the way to it.

const HT_ENDS = Date.parse("2027-01-07T00:00:00+05:30");

const GOALS = {
  redirect:      { label: "Job / vere pani — application ki pampu", rule: "Not a patient. Point them at the job application or support@dermaluxe.ai once; no slots, no treatment talk." },
  respect:       { label: "Vaddannaru — gauravamga", rule: "They told the desk no. Answer what they ask, warmly; at most one soft offer, never chase." },
  show_up:       { label: "Appointment ki vachela chudu", rule: "A slot is booked. Help them arrive: time, location, what to bring, answer doubts. Sell nothing new." },
  return_visit:  { label: "Next session / follow-up book", rule: "Treated here before. Ask how they are doing, then the next session or review." },
  academy_seat:  { label: "Academy counselling / ₹9,999 seat", rule: "Academy enquiry. Course fit, the counselling visit or call, then the ₹9,999 seat reservation." },
  // Owner, 3 Dec 2026: "hair transplantation avasaram unnavallaki hair
  // transplantation book chesela goal pettu". The aim is the transplant
  // itself, not only a visit: the scalp assessment is the first step, and the
  // surgeon fixes the procedure date at that same visit.
  ht_consult:    { label: "Hair transplant book (scalp assessment → akkade HT date)", rule: "Hair transplant enquiry, baldness or a receding hairline (owner, 3 Dec: the goal is that this person books their hair transplant). Recommend FUE hair transplant warmly as the lasting answer for baldness — their own hair from the back of the head, natural hairline, day procedure, back to work in 2-3 days. Step 1 is the surgeon's scalp assessment at the clinic; tell them that once the surgeon has seen the scalp and they decide, their transplant date can be booked at that same visit — no second trip just to book. Clear what usually holds people back — pain (local anaesthesia), scar (FUE, no linear scar), time off, when results show (3-4 months, full 9-12) — one at a time, only what they worry about. The one thing not to do: promise a result or tell them they definitely need it; the surgeon confirms suitability at the assessment." },
  ht_date:       { label: "Hair transplant date fix cheyyi", rule: "They have already been to the clinic and their concern is baldness / hair transplant (owner, 3 Dec: book the transplant). Ask warmly how they are, whether the surgeon's plan is clear, and offer to fix their transplant date — or a quick visit with the surgeon if they still have doubts. Answer what holds them back; never pressure, never promise a result." },
  video_consult: { label: "Okka clinic visit book (dooram)", rule: "They are far from Eluru (owner, 24 Nov 2026: the clinic visit is compulsory). Ask for ONE planned visit to the clinic — a day and a morning or afternoon slot, so it is one trip. A video consultation only if they say plainly that they cannot come." },
  clinic_consult:{ label: "Clinic consultation slot book (₹300)", rule: "Book a doctor consultation at the clinic." },
};

// Transplant enquiries, and — by the owner's decision of 7 Nov ("hairline
// baldness anni HT promote cheyyi") — baldness and a receding hairline too.
// Hair fall alone stays a clinic consultation. The goal is the surgeon's scalp
// assessment, never the surgery: whether a transplant, PRP or medicines suit
// them is the doctor's call, and the rule below says so to the agent.
const HT = /transplant|graft|\bfue\b|\bdhi\b|bald|hairline|receding|male pattern|norwood|ట్రాన్స్‌?ప్లాంట్|బట్టతల/i;
// Hair fall alone is not baldness — but somebody whose hairline is going back
// or whose crown shows is, and they are the ones a transplant is for. The
// agent asks once, and a yes turns the chat towards the transplant.
const HAIRFALL = /hair ?fall|hairfall|juttu (raal|udu)|hair loss|thinning|palcha|జుట్టు రాల/i;
const ACAD = /^\s*academy|academy (course|seat|enquiry|callback|fee)|course enquiry|cosmetology course/i;
const JOB = /\bjob\b|vacancy|resume|\bcv\b|hiring|application/i;

// o: { concern, type, km, intent, status, outcome, booked, treatedBefore, name, slot }
function goalFor(o) {
  const c = String(o.concern || "");
  let key = "clinic_consult";
  if (o.type === "job" || o.intent === "not_patient" || (JOB.test(c) && !/treatment|hair|skin|acne/i.test(c))) key = "redirect";
  else if (o.outcome === "notinterested" || o.outcome === "notravel" || o.status === "closed") key = "respect";
  else if (o.booked || o.status === "booked") key = "show_up";
  else if (ACAD.test(c)) key = "academy_seat";
  else if (HT.test(c)) key = (o.treatedBefore || o.status === "visited") ? "ht_date" : "ht_consult";
  else if (o.treatedBefore || o.status === "visited") key = "return_visit";
  else if (o.km != null && o.km > 80) key = "video_consult";
  const g = GOALS[key];
  let next = "";
  // A course enquiry has no "concern" and no clinic slot: its steps are the
  // person, the course, then a counselling call with the academy team.
  if (key === "academy_seat") {
    next = !o.name ? "peru adugu" : (o.needPhone && !o.phone) ? "10-digit mobile number adugu (academy team call kosam)" : "e course (Skin / Hair / Skin + Hair) ani adigi, academy team tho counselling call / visit time offer cheyyi";
  } else if (["clinic_consult", "video_consult", "ht_consult", "ht_date", "return_visit"].includes(key)) {
    next = !c.trim() ? "concern adugu" : !o.name ? "peru adugu" : (o.needPhone && !o.phone) ? "10-digit mobile number adugu (WhatsApp lo slot confirm kosam)" : !o.slot ? (key === "ht_consult" ? "scalp assessment ki 2 slots offer cheyyi (nachithe assessment roje HT date book)" : key === "ht_date" ? "HT date ki 2 rojulu offer cheyyi" : "2 slots offer cheyyi") : "slot confirm cheyyi";
  }
  let rule = g.rule;
  if (key === "clinic_consult" && HAIRFALL.test(c)) rule += " Hair fall: ask ONCE, gently, whether the hairline is going back or the top/crown shows the scalp. If yes, that is baldness — follow the hair transplant goal (assessment, then their transplant date). If no, stay with the consultation.";
  let label = g.label;
  if (key === "ht_consult" && Date.now() < HT_ENDS) label = "Hair transplant book — FREE scalp assessment, akkade HT date"; // owner's decision, data-owner="ht-offer-2026-11"
  return { key, label, rule, next };
}

// Instagram, Messenger and the website chat know no number and keep no desk
// record of their own until a lead is saved, so the goal is read from what the
// person has written so far (owner, 8 Nov: goals for every agent).
function fromChat(texts, o) {
  const said = (texts || []).filter(Boolean).join(" \n ").slice(-1500);
  return goalFor(Object.assign({ concern: said, needPhone: true }, o || {}));
}

// The line the agent reads.
function contextLine(g) {
  if (!g) return "";
  return `[GOAL for this person: ${g.label}. ${g.rule}${g.next ? " Next step: " + g.next + "." : ""} Every reply moves one step toward it — but if the patient clearly wants something else, follow them.] `;
}

module.exports = { goalFor, fromChat, contextLine, GOALS, HT };
