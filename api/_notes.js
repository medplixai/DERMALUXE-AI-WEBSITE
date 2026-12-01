// Notes the app writes by itself, as opposed to notes a person wrote.
//
// Every Call tap sends the patient a heads-up WhatsApp and writes
// "📲 Call heads-up WhatsApp vellindi" on the lead, so the caller can see it
// went. Until 1 Dec 2026 that note counted as the desk having dealt with the
// lead: one tap of Call — even a call never made, or cut before it rang —
// took the lead off "Ippude call" and "Waiting", stopped its waiting clock,
// and nobody saw it again (desk PDF 1 Dec, point 2: "Call button click
// chestu unte lead miss ayipotundi"). The note stays on the card; it just no
// longer counts as a touch. Only a call result, a typed note or a stage does.
const AUTO = /heads-up WhatsApp vellindi/i;
function isAuto(n) { return !!(n && (n.auto || AUTO.test(String(n.text || "")))); }
function real(list) { return (Array.isArray(list) ? list : []).filter((n) => !isAuto(n)); }
module.exports = { isAuto, real };
