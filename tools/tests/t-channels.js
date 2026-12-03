// The other doors: Instagram DMs and comments, Facebook Messenger, and the
// phone line (the Twilio receptionist and the Exotel missed-call bridge).
//
// Each is a webhook anybody could post to, so first: without the shared
// secret, nothing gets in — and with no secret configured, still nothing.
// Then the same promises the WhatsApp agent keeps: a redelivered message is
// answered once, a conversation keeps one lead, and the desk's status and
// notes survive the patient writing again. A missed call gets one WhatsApp,
// not one per ring.
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

process.env.WA_WEBHOOK_TOKEN = "hook";
process.env.IG_PAGE_TOKEN = "page";
process.env.IG_AGENT_ENABLED = "1";
process.env.ANTHROPIC_API_KEY = "test";
process.env.LEAD_NOTIFY_PHONES = "9989325777";

let claude = [], claudeCalls = 0, claudeDown = false, privateRefused = false;
const dms = [], comments = [], privates = [], publics = [];
global.fetch = async (url, opt) => {
  const u = String(url);
  if (u.includes("api.anthropic.com")) {
    if (/You fix one WhatsApp reply/.test(String((opt && opt.body) || ""))) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.parse(opt.body).messages[0].content.split("\n")[1] || "ok" }] }) };   // the editor's rewrite is not a patient turn
    claudeCalls++;
    if (claudeDown) return { ok: false, status: 529, json: async () => ({}), text: async () => "overloaded" };
    const next = claude.length ? claude.shift() : { reply: "Namaste 🙏", lead: null };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(next) }] }) };
  }
  if (u.includes("/me/messages")) {
    const b = JSON.parse(opt.body);
    if (b.recipient.comment_id) {   // a private reply to a comment
      if (privateRefused) return { ok: false, status: 400, json: async () => ({}), text: async () => "refused" };
      privates.push({ to: b.recipient.comment_id, text: b.message.text }); return { ok: true, json: async () => ({}) };
    }
    dms.push({ to: b.recipient.id, text: (b.message || {}).text || "" }); return { ok: true, json: async () => ({}) };
  }
  if (u.includes("/private_replies") || u.includes("/replies")) { comments.push(u); publics.push({ on: u.split("/").slice(-2)[0], text: JSON.parse(opt.body).message }); return { ok: true, json: async () => ({}) }; }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};
const n = require(path.join(API, "_notify.js"));
n.waHandoff = async () => ({ ok: true });

const ig = h.load("instagram"), fb = h.load("messenger");
const exotel = h.load("exotel"), call = h.load("voice-call");
const leads = () => h.run(["LRANGE", "dl_leads", "0", "-1"]).map((x) => JSON.parse(x));
let mid = 0;
const igDm = (from, text) => ({ object: "instagram", entry: [{ id: "ourpage", messaging: [{ sender: { id: from }, message: { mid: "ig." + (++mid), text } }] }] });
const fbDm = (from, text) => ({ object: "page", entry: [{ id: "ourpage", messaging: [{ sender: { id: from }, message: { mid: "fb." + (++mid), text } }] }] });
const hook = { token: "hook" };

(async () => {
  console.log("THE OTHER DOORS\n");

  console.log("  — who gets in —");
  for (const [name, mod, body] of [["Instagram", ig, igDm("u1", "hi")], ["Messenger", fb, fbDm("u1", "hi")]]) {
    is((await h.call(mod, { token: "guess" }, body)).code, 403, `${name}: a message without the webhook's token is refused`);
    delete process.env.WA_WEBHOOK_TOKEN;
    is((await h.call(mod, {}, body)).code, 403, `${name}: and with no token configured at all, it still refuses`);
    process.env.WA_WEBHOOK_TOKEN = "hook";
    is((await h.call(mod, { "hub.mode": "subscribe", "hub.verify_token": "hook", "hub.challenge": "7" })).bin, "7", `${name}: Meta's handshake is answered`);
  }
  is((await h.call(ig, { setup: "1", key: "guess" })).code, 401, "the Instagram setup helper needs the admin key");

  const facts = require(path.join(API, "_facts.js")), realNow = Date.now;
  Date.now = () => Date.parse("2026-11-06T09:00:00+05:30");
  const onTheDay = facts.clinicFacts("Instagram", "");
  Date.now = () => Date.parse("2026-11-07T00:00:00+05:30");
  const dayAfter = facts.clinicFacts("Instagram", "");
  Date.now = realNow;
  is([/6 November 2026, 10:32 AM/.test(onTheDay), /NEVER invent one/.test(onTheDay), /GRAND OPENING/.test(dayAfter)], [true, true, false], "every agent knows the opening until the day is over, and stops inviting after it");
  Date.now = () => Date.parse("2026-11-20T10:00:00+05:30");
  const htOn = facts.clinicFacts("WhatsApp", "");
  Date.now = () => Date.parse("2027-01-07T00:30:00+05:30");
  const htOff = facts.clinicFacts("WhatsApp", "");
  Date.now = realNow;
  is([/₹59,999 all-inclusive, up to 3,000 grafts/.test(htOn), /NEVER call the hair transplant or the surgery "free"/.test(htOn), /HAIR TRANSPLANT PACKAGE/.test(htOff)], [true, true, false],
    "the hair transplant package is known until 6 January (extended on 3 Dec), never as 'free', and gone the day after");
  is(/₹20 per graft/.test(htOn), true, "and the agent knows grafts beyond 3,000 are ₹20 each (owner, 9 Nov)");
  // The editor must let an honest total through — 3,500 grafts is ₹59,999 +
  // 500 × ₹20 — and still catch a number that is not the package plus ₹20s.
  Date.now = () => Date.parse("2026-11-20T10:00:00+05:30");
  const htCodes = (r) => require(path.join(API, "_lint.js")).lintReply({ reply: r }, "3500 grafts kavali, cost entha?", [], {}).map((f) => f.code);
  is([htCodes("3,500 grafts ki ₹59,999 + 500 × ₹20 = ₹69,999 andi. Surgeon garu scalp chusi exact count cheptaru. Assessment ki eppudu ravagalaru?").includes("price_quoted"),
      htCodes("3,500 grafts ki ₹69,990 andi.").includes("price_quoted"), htCodes("Extra grafts ₹20 choppuna andi.").includes("price_quoted")], [false, true, false],
    "a per-graft total the owner's rule produces passes the editor; a made-up figure near it is still caught; ₹20 itself is not a treatment price");
  Date.now = realNow;
  const G = require(path.join(API, "_goal.js")).goalFor;
  is([G({ concern: "Hair transplant cost" }).key, G({ concern: "Acne", km: 330 }).key, G({ concern: "Academy course enquiry – Skin" }).key,
      G({ concern: "Hair fall", outcome: "notravel" }).key, G({ type: "job", concern: "Nursing" }).key, G({ concern: "Pigmentation", booked: true }).key, G({ concern: "Acne", km: 5 }).key],
    ["ht_consult", "video_consult", "academy_seat", "respect", "redirect", "show_up", "clinic_consult"],
    "every lead gets one goal from what is known: transplant, far away, academy, said no, job, booked, or a clinic consultation");
  is([G({ concern: "Hair fall & male pattern baldness (hairline receding)" }).key, G({ concern: "Hair fall – 6 nelala lopu" }).key, /promise a result/i.test(G({ concern: "baldness" }).rule)],
    ["ht_consult", "clinic_consult", true], "baldness and a receding hairline go to the transplant consultation (owner, 7 Nov), hair fall alone does not, and surgery is never promised");
  is([G({ concern: "" }).next, G({ concern: "Acne" }).next, G({ concern: "Acne", name: "Ravi" }).next], ["concern adugu", "peru adugu", "2 slots offer cheyyi"],
    "and the next step is the one missing piece on the way to it");
  // 3 Dec 2026, owner: "hair transplantation avasaram unnavallaki hair
  // transplantation book chesela goal pettu".
  is([/book/i.test(G({ concern: "baldness" }).label), /transplant date/i.test(G({ concern: "baldness" }).rule), G({ concern: "baldness", name: "Ravi" }).next.includes("HT date"),
      G({ concern: "Hair transplant", treatedBefore: true }).key, G({ concern: "Acne", treatedBefore: true }).key, G({ concern: "Hair transplant", booked: true }).key],
    [true, true, true, "ht_date", "return_visit", "show_up"],
    "a transplant enquiry aims at booking the transplant: assessment first, the date at that visit; somebody already seen is asked to fix the date; a booked slot stays a booked slot");
  is([/crown/.test(G({ concern: "Hair fall" }).rule), /crown/.test(G({ concern: "Acne" }).rule), G({ concern: "Hair fall" }).key],
    [true, false, "clinic_consult"], "hair fall alone stays a consultation, but the agent asks once whether the hairline or the crown has gone, which is who a transplant is for");
  const GF = require(path.join(API, "_goal.js")).fromChat;
  is([GF(["hi", "hair transplant cost entha?"]).key, GF(["academy course details kavali"]).key, GF(["acne undi"], { name: "Sita" }).next],
    ["ht_consult", "academy_seat", "10-digit mobile number adugu (WhatsApp lo slot confirm kosam)"],
    "Instagram, Messenger and the website read the same goal from what was written, and ask the number before the slot");
  // 22 Nov 2026, owner: "AI assistant ani asalu cheppakudadhu". The first
  // reply carries no AI notice; asked, the agent still tells the truth.
  is([typeof facts.withAiLine, typeof facts.AI_LINE], ["undefined", "undefined"], "the first reply of a chat no longer has an AI line added to it");
  const brief = facts.clinicFacts("WhatsApp", "");
  is([/never claim to be a person/.test(brief), /tell the truth/.test(brief), /Ee chat lo DermaLuxe AI help/.test(brief)], [true, true, false],
    "the agent is told not to announce it, never to claim to be a person, and to tell the truth when asked");
  const lint = require(path.join(API, "_lint.js")), stubFetch = global.fetch, realKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = realKey || "test";
  const whole = { reply: "Hair transplant cost grafts batti untundi andi. Doctor garu scalp chusi exact ga cheptaru. Meeru e ooru nundi? Mee peru enti?" };
  const cut = (stop) => async () => ({ ok: true, json: async () => ({ stop_reason: stop, content: [{ type: "text", text: "Namaste 🙏 DermaLu" }] }) });
  global.fetch = cut("max_tokens");
  const stopped = await lint.rewrite(whole, [{ code: "two_questions", note: "one question" }], "cost entha?", {});
  global.fetch = cut("end_turn");
  const shrunk = await lint.rewrite(whole, [{ code: "two_questions", note: "one question" }], "cost entha?", {});
  global.fetch = stubFetch;
  if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = realKey;
  is([stopped.out.reply, shrunk.out.reply], [whole.reply, whole.reply], "an editor's rewrite that stopped half-way, or lost most of the reply, never replaces the whole reply");
  is([lint.cutMidWord("Namaste 🙏 Mee concern cheppand", "Namaste 🙏 Mee concern cheppandi 😊"), lint.cutMidWord("Mee concern cheppandi", "Mee concern cheppandi 😊")], [true, false],
    "a rewrite that ends half-way through one of the original's words is spotted, a whole one is not");
  is(lint.dropLabel({ reply: "Namaste Mahadev garu 🙏 DermaLuxe nunchi.\nMee concern enti, Mahadev garu?" }, "Mahadev").reply, "Namaste 🙏 DermaLuxe nunchi.\nMee concern enti?",
    "a WhatsApp profile label used as a name is taken out without asking the model");
  const codes = (r, s) => lint.lintReply({ reply: r }, s || "hi", [], {}).map((f) => f.code);
  is([codes("Done! Ivala 6:30 PM ki note chesanu. Mee peru cheppandi, booking confirm chestాను?").includes("mixed_script"), codes("మీ concern ఏమిటి అండి?", "హలో అండి").includes("mixed_script")], [true, false],
    "Telugu letters slipped into a Tenglish word are caught; a Telugu reply to a Telugu writer is left alone");
  is(codes("Launch offer ₹49,999 (regular ₹1,00,000) — ₹9,999 tho seat lock cheyochu. Seat reserve cheddama?").includes("price_quoted"), false,
    "the academy's regular fee is a published fee, not a quoted price");
  const satNow = Date.now; Date.now = () => Date.parse("2026-11-07T10:00:00+05:30");
  const sat = facts.nowIstCtx(); Date.now = () => Date.parse("2026-11-07T21:30:00+05:30");
  const satLate = facts.nowIstCtx(); Date.now = satNow;
  is([/Saturday/.test(sat), /"repu" is SUNDAY/.test(sat), /offer Monday/.test(satLate)], [true, true, true], "every agent's clock says on a Saturday that tomorrow is a closed Sunday");

  // The real notify module, not the harness's stub: the window check is the point.
  const np = require.resolve(path.join(API, "_notify.js")), stubNotify = require.cache[np];
  delete require.cache[np];
  const realNotify = require(np);
  require.cache[np] = stubNotify;
  const graph = [];
  global.fetch = async (url, opt) => { graph.push(JSON.parse(opt.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m" }] }), text: async () => "" }; };
  process.env.WA_CLOUD_TOKEN = process.env.WA_CLOUD_TOKEN || "test";
  const alert = "🚨 *New Lead!* (whatsapp)\n👤 Ravi\n📱 9876543210\n💬 Hair transplant\n\nAnni leads: dermaluxe.ai/leads.html\n_(Reply *ok* — next alerts kuda ravadaniki)_";
  await realNotify.teamSend({}, "9949134666", alert);
  const shut = graph.shift() || {};
  await realNotify.markWindow({}, "9949134666");
  await realNotify.teamSend({}, "9949134666", alert);
  const open = graph.shift() || {};
  global.fetch = stubFetch;
  is([shut.type, shut.template && shut.template.name, JSON.stringify(shut).includes("\\n"), JSON.stringify(shut).includes("Ravi · 📱 9876543210")],
    ["template", "daily_digest_ping", false, true], "a team member who hasn't written in 24 hours still gets the alert, on one line, through the template");
  is([open.type || "text", open.text && open.text.body], ["text", alert], "once they have written, the full alert goes as plain text");
  // 19 Nov, 6:45 PM: "calls inka cheyyaledu" went as plain text to the owner
  // and three managers, none of whom had written that day — five alerts
  // dropped by Meta after a 200. An alert with a template of its own uses it.
  graph.length = 0;
  global.fetch = async (url, opt) => { graph.push(JSON.parse(opt.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m" }] }), text: async () => "" }; };
  await realNotify.teamSend({}, "9876500901", "📞 *Calls inka cheyyaledu* (6 PM)\n• Hema: 3 leads", { name: "staff_calls_pending", params: ["6 PM", "Hema – 3", "3"] });
  const own = graph.shift() || {};
  global.fetch = stubFetch;
  is([own.type, own.template && own.template.name, graph.length], ["template", "staff_calls_pending", 0], "a calls-pending alert to a shut window goes as its own template, once, not as plain text");
  // 21 Nov: team phones were sent template after template nobody answered,
  // and Meta began refusing them (131049), the manager's login code with them.
  graph.length = 0;
  global.fetch = async (url, opt) => { graph.push(JSON.parse(opt.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m" }] }), text: async () => "" }; };
  const TP = "9876500905", cap = realNotify.TEAM_TPL_CAP;
  const g = require(path.join(API, "_guard.js"));
  // 21 Nov evening: the cap held 32 lead alerts from the clinic phone, which
  // Meta had never refused. A phone that receives fine gets every one.
  const FINE = "9876500906";
  for (let i = 1; i <= cap + 5; i++) await realNotify.teamSend({}, FINE, `🚨 *New Lead!* (whatsapp)\n👤 Fine ${i}`);
  is(graph.filter((x) => x.type === "template" && /Fine \d/.test(JSON.stringify(x))).length, cap + 5,
    "a team phone Meta has never refused gets every alert, however many leads come in");
  graph.length = 0;
  await g.kvCommand({}, ["SET", `wa:failph:${TP}`, JSON.stringify({ ts: Date.now(), code: 131049, title: "healthy ecosystem" })]);
  const outs = [];
  for (let i = 1; i <= cap + 3; i++) outs.push(await realNotify.teamSend({}, TP, `🚨 *New Lead!* (whatsapp)\n👤 Lead ${i}`));
  const tpls = graph.filter((g) => g.type === "template");
  is([cap, tpls.length, tpls.slice(0, cap).every((g) => /Lead \d/.test(JSON.stringify(g))), /aagi unnayi.*ok/.test(JSON.stringify(tpls[cap] || {}))], [3, 4, true, true],
    "a phone Meta has refused (131049) gets three alert templates a day, then one saying more are waiting and asking for an ok — and nothing more");
  is(outs.every(Boolean), true, "the callers hear the alerts were taken (they are held, not lost)");
  graph.length = 0;
  await realNotify.markWindow({}, TP);
  const flushed = graph.filter((g) => g.text).map((g) => g.text.body).join("\n");
  is([/Aagi unna alerts \(3\)/.test(flushed), /Lead 4/.test(flushed) && /Lead 5/.test(flushed) && /Lead 6/.test(flushed), /Lead 1\b/.test(flushed)], [true, true, false],
    "the moment that phone writes in, the three held alerts arrive in full, with their times; the ones already sent do not repeat");
  graph.length = 0;
  await realNotify.markWindow({}, TP);
  is(graph.length, 0, "a second message from them sends nothing twice");
  await realNotify.teamSend({}, TP, "🚨 *New Lead!* (whatsapp)\n👤 Lead 7");
  is([graph.length, !!(graph[0] || {}).text], [1, true], "with the window open, alerts go as text and are not counted");
  // 20 Nov: twenty messages written as "plain text, else the template" went
  // as plain text to shut windows; Meta said 200, dropped them, and the
  // template never ran. A free-form send to a shut window is now a false.
  graph.length = 0;
  global.fetch = async (url, opt) => { graph.push(JSON.parse(opt.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m" }] }), text: async () => "" }; };
  const shutText = await realNotify.sendWa("9876500902", "Mee follow-up");
  const shutPic = await realNotify.sendWaImageLink("9876500902", "https://www.dermaluxe.ai/x.jpg", "poster");
  const shutPdf = await realNotify.sendWaDocLink("9876500902", "https://www.dermaluxe.ai/x.pdf", "Day-1.pdf", "material");
  const shutBtn = await realNotify.sendWaButtons("9876500902", "Vastunnara?", ["✅ Vastunnanu"]);
  const nothing = graph.length;
  await realNotify.markWindow({}, "9876500902");
  const openText = await realNotify.sendWa("9876500902", "Mee follow-up");
  global.fetch = stubFetch;
  is([shutText, shutPic, shutPdf, shutBtn, nothing], [false, false, false, false, 0], "text, picture, PDF or buttons to a shut window: nothing is sent, and the caller hears no — so its template runs");
  is([openText, graph.length], [true, 1], "once they have written, the same text goes");
  const fs = require("fs");
  const bare =["_queue.js", "cron-backup.js", "_review.js", "cron-exam.js"].filter((f) => /notify\.sendWa\(/.test(fs.readFileSync(path.join(API, f), "utf8")));
  is(bare, [], "the calls, backup, review and exam messages to the team never go as bare plain text");
  // 21 Nov, 8:30 AM: cron-post had its own WhatsApp send, and the "post live"
  // message to three team phones was dropped. Only these may talk to Meta
  // directly: notify itself, the agent's in-window replies, Instagram, and
  // the poster cron, which checks the window first.
  const direct = fs.readdirSync(API).filter((f) => f.endsWith(".js") && /graph\.facebook\.com\/v[\d.]+\/\$\{[^}]+\}\/messages/.test(fs.readFileSync(path.join(API, f), "utf8")));
  is(direct.filter((f) => !["_notify.js", "whatsapp.js", "instagram.js", "cron-daily.js"].includes(f)), [], "no other file sends WhatsApp messages around notify's window check");
  graph.length = 0;
  global.fetch = async (url, opt) => { graph.push(JSON.parse(opt.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m" }] }), text: async () => "" }; };
  const broke = { text: async () => '{"type":"error","error":{"message":"Your credit balance is too low to access the Anthropic API."}}' };
  await realNotify.aiFailed(broke); const firstWave = graph.length;
  await realNotify.aiFailed(broke);
  global.fetch = stubFetch;
  is([firstWave > 0, graph.length, JSON.stringify(graph[0] || {}).includes("credits aipoyayi")], [true, firstWave, true],
    "when the AI account runs dry the team is told, once, not on every message");
  // 25 Nov: the monthly spend limit, in words the check did not know — 16 hours, nobody told.
  h.run(["DEL", "ai:down"]); graph.length = 0;
  global.fetch = async (url, opt) => { graph.push(JSON.parse(opt.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: "m" }] }), text: async () => "" }; };
  await realNotify.aiFailed({ text: async () => '{"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC."}}' });
  global.fetch = stubFetch;
  is([graph.length > 0, JSON.stringify(graph[0] || {}).includes("spend limit")], [true, true], "when the account's spend limit is reached the team is told too, and where to raise it");

  console.log("\n  — Instagram —");
  claudeCalls = 0;
  const twice = igDm("ig-anu", "hi, pimples");
  await h.call(ig, hook, twice); await h.call(ig, hook, twice);
  is(claudeCalls, 1, "a redelivered DM is answered once");
  is(dms.filter((d) => d.to === "ig-anu").length, 1, "one reply, not two");
  const ourOwn = { object: "instagram", entry: [{ id: "ourpage", messaging: [{ sender: { id: "ourpage" }, message: { mid: "x1", text: "hi", is_echo: true } }] }] };
  claudeCalls = 0;
  await h.call(ig, hook, ourOwn);
  is(claudeCalls, 0, "our own sent messages coming back are not answered");
  claude.push({ reply: "Thanks Anu 🙏", lead: { name: "Anu", phone: "9876500401", concern: "Acne", heat: "warm" } });
  await h.call(ig, hook, igDm("ig-anu", "Anu, 9876500401"));
  let L = leads().filter((l) => l.src_id === "ig-anu");
  is([L.length, L[0].type, L[0].phone], [1, "instagram", "9876500401"], "a DM with a name becomes an Instagram lead");
  const k1 = `${L[0].ts}|9876500401`;
  h.run(["HSET", "dl_status", k1, "contacted"]);
  h.run(["HSET", "dl_notes", k1, JSON.stringify([{ ts: Date.now(), by: "Desk", text: "Called" }])]);
  await new Promise((r) => setTimeout(r, 3));
  claude.push({ reply: "Ok 🙏", lead: { name: "Anu", phone: "9876500401", concern: "Acne scars", heat: "hot" } });
  await h.call(ig, hook, igDm("ig-anu", "scars kuda"));
  L = leads().filter((l) => l.src_id === "ig-anu");
  const k2 = `${L[0].ts}|9876500401`;
  is([L.length, L[0].concern], [1, "Acne scars"], "writing again keeps one lead, with the fuller concern");
  is([h.run(["HGET", "dl_status", k2]), JSON.parse(h.run(["HGET", "dl_notes", k2]) || "[]").length], ["contacted", 1], "and the desk's status and note stay on it");
  const cmt = (id, from) => ({ object: "instagram", entry: [{ id: "ourpage", changes: [{ field: "comments", value: { id, text: "price entha?", from: { id: from, username: "someone" } } }] }] });
  claude.push({ dm: "Hi! DM lo details pampam 🙏", public_reply: "Check your DMs 😊" });
  claudeCalls = 0;
  await h.call(ig, hook, cmt("c1", "fan1")); await h.call(ig, hook, cmt("c1", "fan1"));
  is(claudeCalls, 1, "a comment is answered once, however often Meta sends it");
  claudeCalls = 0;
  await h.call(ig, hook, cmt("c2", "ourpage"));
  is(claudeCalls, 0, "and our own replies are not answered");

  const said = (id, from, text) => ({ id, text, from: { id: from, username: from } });
  const batch = (...values) => ({ object: "instagram", entry: [{ id: "ourpage", changes: values.map((value) => ({ field: "comments", value })) }] });
  claudeCalls = 0; privates.length = 0; publics.length = 0;
  claude.push({ dm: "Hi 🙏 WhatsApp: 99591 34666", public_reply: "Details DM chesam 💬" }, { dm: null, public_reply: "Thank you 🙏" }, { dm: null, public_reply: "Thank you 🙏" });
  await h.call(ig, hook, batch(said("c3", "fan3", "address ekkada?"), said("c4", "fan4", "All the best 👏"), said("c5", "fan5", "Super")));
  is([claudeCalls, privates.length, publics.length], [3, 1, 3], "three comments in one delivery get three answers, not one");
  const cl = leads().filter((l) => l.type === "ig_comment");
  is([cl.some((l) => l.name === "@fan3" && /address ekkada/.test(l.concern) && l.heat === "warm"), cl.some((l) => l.name === "@fan4"), cl.some((l) => l.name === "@fan5")], [true, false, false],
    "a question reaches the desk as a warm lead; praise is answered but is not a lead (9 Nov: twelve of them sat in the list with nothing to do)");
  claude.push({ dm: "Acne ki help chestam 🙏 number cheppandi", public_reply: "Details DM chesam 💬" }, { dm: "Thank you 😊", public_reply: "Thank you 🙏" });
  await h.call(ig, hook, batch(said("c3b", "fan3b", "naku acne problem undi"), said("c3c", "fan3c", "@ram.09._ thanks Praveen")));
  const cl2 = leads().filter((l) => l.type === "ig_comment");
  is([cl2.some((l) => l.name === "@fan3b" && l.heat === "warm"), cl2.some((l) => l.name === "@fan3c")], [true, false], "a problem named without a question mark is a warm lead; a thank-you to a friend is not a lead");
  claude.push({ reply: "Acne ki baaga help chestam 🙏 Mee number cheppandi?", lead: { name: "", phone: "", concern: "Acne", heat: "warm" } });
  await h.call(ig, hook, igDm("ig-nophone", "acne undi"));
  const igNp = leads().filter((l) => l.src_id === "ig-nophone");
  is([igNp.length, igNp[0] && igNp[0].concern, igNp[0] && !igNp[0].phone], [1, "Acne", true], "an Instagram enquiry with a concern but no number is on the desk's list too");

  privates.length = 0; publics.length = 0; privateRefused = true;
  claude.push({ dm: "Hi 🙏 details ivi", public_reply: "Details DM chesam 💬" });
  await h.call(ig, hook, batch(said("c6", "fan6", "price entha?")));
  privateRefused = false;
  is([privates.length, publics.map((p) => p.text)], [0, ["Thank you 🙏 Details kosam WhatsApp cheyandi: 99591 34666"]], "when Instagram refuses the private reply, the number goes in public, not \"DM chesam\"");

  publics.length = 0;
  claude.push({ dm: null, public_reply: "Laser ₹4,500 per session 😊" });
  await h.call(ig, hook, batch(said("c7", "fan7", "laser cost?")));
  is(publics.map((p) => p.text), ["Thank you 🙏 Details kosam WhatsApp cheyandi: 99591 34666"], "a public reply quoting a price never goes out");

  publics.length = 0; claudeDown = true;
  await h.call(ig, hook, batch(said("c8", "fan8", "appointment kavali"), said("c9", "fan9", "Congratulations 🎉")));
  claudeDown = false;
  is(publics.map((p) => p.on), ["c8"], "with the model down, a question still gets the WhatsApp number and praise gets nothing");

  // Comments from before the webhook, read back each hour (owner, 7 Nov).
  const igMod = require(path.join(API, "instagram.js"));
  is([["Interested", true], ["DM please", true], ["Call me", true], ["How much", true], ["opening eppudu", true], ["ధర ఎంత", true], ["మీరు ఆదివారం ఓపెన్ ఉంటారా చెప్పండి", true], ["meeru sunday open untara", true], ["naku acne problem undi", true],
      ["చాలా బాగుంది", false], ["ధన్యవాదాలు", false], ["Super macha 🔥", false], ["Wishing Oscar all the best", false], ["Congratulations Dr Meghana garu proud of you", false], ["💖💖💖 @a @b", false], ["🔥🔥🔥🔥", false]]
      .filter((c) => igMod.isEnquiry(c[0]) !== c[1]).map((c) => c[0]), [],
    "what counts as an enquiry: interest, a question or a concern in any script — not praise, Telugu praise, or a friend's nickname that looks like the word for a spot");
  const keepFetch = global.fetch;
  process.env.IG_LOGIN_TOKEN = "login";
  privates.length = 0; publics.length = 0;
  global.fetch = async (url, opt) => {
    const u = String(url);
    if (/graph\.instagram\.com\/v[\d.]+\/me\?/.test(u)) return { ok: true, json: async () => ({ user_id: "ourig", username: "dermaluxe.ai" }) };
    if (/\/me\/media\?/.test(u)) return { ok: true, json: async () => ({ data: [{ id: "m1", timestamp: new Date().toISOString() }] }) };
    if (/\/m1\/comments\?/.test(u)) return { ok: true, json: async () => ({ data: [
      { id: "stale1", text: "doctor eppudu untaru?", username: "late", timestamp: new Date(Date.now() - 10 * 86400000).toISOString(), from: { id: "u9", username: "late" }, replies: { data: [] } },
      { id: "old1", text: "hair transplant cost entha?", username: "asker", from: { id: "u1", username: "asker" }, replies: { data: [] } },
      { id: "old2", text: "Super 😍", username: "fan", from: { id: "u2", username: "fan" }, replies: { data: [] } },
      { id: "old3", text: "price?", username: "done", from: { id: "u3", username: "done" }, replies: { data: [{ username: "dermaluxe.ai", from: { id: "ourig" } }] } },
    ] }) };
    if (/ig\.refresh|refresh_access_token/.test(u)) return { ok: false, json: async () => ({}) };
    return keepFetch(url, opt);
  };
  claude.push({ dm: "Hi 🙏 doctor Mon–Sat untaru", public_reply: "Details DM chesam 💬" }, { dm: "Hi 🙏 WhatsApp: 99591 34666", public_reply: "Details DM chesam 💬" }, { dm: "Thank you 😊 skin leda hair doubt unte adagandi", public_reply: "Thank you 🙏" });
  const sw = await igMod.sweepIgComments(h.cfg || {}, 20);
  global.fetch = keepFetch; delete process.env.IG_LOGIN_TOKEN;
  const swl = leads().filter((l) => l.type === "ig_comment");
  // 13 Nov 2026: Instagram refuses a private reply to a comment over 7 days
  // old, and the sweep tried one every hour.
  is([privates.some((x) => x.to === "stale1"), publics.some((x) => x.on === "stale1" && !/DM chesam/.test(x.text))], [false, true],
    "a comment over a week old is not sent a private reply bound to fail — it gets the public reply with the number, never 'DM chesam'");
  is(String(h.run(["TTL", "ig:c:old1"])) > String(7 * 86400) || Number(h.run(["TTL", "ig:c:old1"])) > 7 * 86400, true, "and a handled comment stays marked longer than the sweep looks back, so it is not tried again on day eight");
  is([sw.handled - 1, swl.some((l) => l.name === "@asker" && l.heat === "warm"), swl.some((l) => l.name === "@fan" && l.heat === "cold"), swl.some((l) => l.name === "@done")],
    [2, true, false, false], "old comments we never answered are answered — the question becomes a lead, the praise does not — and one we already answered is left");

  dms.length = 0;
  claude.push({ reply: "Hi Ravi 🙏", lead: null }, { reply: "Hi Sita 🙏", lead: null });
  await h.call(ig, hook, { object: "instagram", entry: [
    { id: "ourpage", messaging: [{ sender: { id: "ig-b1" }, message: { mid: "ig.b1", text: "hello" } }] },
    { id: "ourpage", messaging: [{ sender: { id: "ig-b2" }, message: { mid: "ig.b2", text: "hi" } }] }] });
  is(["ig-b1", "ig-b2"].every((who) => dms.some((d) => d.to === who)), true, "two DMs in one delivery are both answered");

  dms.length = 0; claudeCalls = 0;
  const wordless = (who, extra) => ({ object: "instagram", entry: [{ id: "ourpage", messaging: [{ sender: { id: who }, message: Object.assign({ mid: "ig.w" + (++mid) }, extra) }] }] });
  await h.call(ig, hook, wordless("ig-reel", { attachments: [{ type: "ig_reel", payload: { reel_video_id: "1" } }] }));
  await h.call(ig, hook, wordless("ig-story", { attachments: [{ type: "story_mention", payload: { url: "https://cdn/x" } }] }));
  is([claudeCalls, dms.some((d) => d.to === "ig-reel"), dms.some((d) => d.to === "ig-story")], [2, true, true], "a shared reel or a story mention with no words still gets a reply");
  claudeCalls = 0;
  await h.call(ig, hook, wordless("ig-del", { is_deleted: true }));
  is(claudeCalls, 0, "a deleted message does not");

  // Of 7 Instagram DM leads in three weeks, 3 gave a number and 0 booked
  // (9 Nov): the bookings happen on WhatsApp, so the menu now has a door
  // there, and the tap is answered without asking the model.
  dms.length = 0; claudeCalls = 0;
  const tapped = { object: "instagram", entry: [{ id: "ourpage", messaging: [{ sender: { id: "ig-tap" }, message: { mid: "ig.tap1", text: "📱 WhatsApp lo", quick_reply: { payload: "wa" } } }] }] };
  await h.call(ig, hook, tapped);
  const tapReply = (dms.find((d) => d.to === "ig-tap") || {}).text || "";
  is([claudeCalls, /wa\.me\/919959134666/.test(tapReply), /10-digit number/.test(tapReply)], [0, true, true],
    "the '📱 WhatsApp lo' quick reply gets the link and the ask for a number, with no model call");
  dms.length = 0;
  await h.call(ig, hook, igDm("ig-tap2", "whatsapp lo"));
  is([claudeCalls, /wa\.me/.test((dms.find((d) => d.to === "ig-tap2") || {}).text || "")], [0, true], "typing the same words does the same");

  console.log("\n  — Messenger —");
  claudeCalls = 0;
  const fbTwice = fbDm("fb-ravi", "hello");
  await h.call(fb, hook, fbTwice); await h.call(fb, hook, fbTwice);
  is(claudeCalls, 1, "a redelivered message is answered once");
  claude.push({ reply: "Thanks Ravi 🙏", lead: { name: "Ravi", phone: "9876500402", concern: "Hair fall" } });
  await h.call(fb, hook, fbDm("fb-ravi", "Ravi 9876500402 hair fall"));
  let F = leads().filter((l) => l.src_id === "fb-ravi");
  const f1 = `${F[0].ts}|9876500402`;
  h.run(["HSET", "dl_status", f1, "booked"]);
  await new Promise((r) => setTimeout(r, 3));
  claude.push({ reply: "Ok", lead: { name: "Ravi", phone: "9876500402", concern: "Hair fall, dandruff" } });
  await h.call(fb, hook, fbDm("fb-ravi", "dandruff kuda"));
  F = leads().filter((l) => l.src_id === "fb-ravi");
  is([F.length, h.run(["HGET", "dl_status", `${F[0].ts}|9876500402`])], [1, "booked"], "one lead, and the desk's status survives");
  claudeCalls = 0;
  for (let i = 0; i < 16; i++) await h.call(fb, hook, fbDm("fb-spam", "m" + i));
  is(claudeCalls, 15, "fifteen messages an hour reach the model, not more");

  console.log("\n  — a missed call (Exotel) —");
  process.env.EXOTEL_TOKEN = "exo";
  is((await h.call(exotel, { token: "hook", event: "missed", CallFrom: "09876500403" })).code, 403, "the telephony vendor's own secret, not the Meta one");
  h.sent.length = 0;
  const m1 = await h.call(exotel, { token: "exo", event: "missed", CallFrom: "09876500403" });
  is([m1.code, m1.body.sent], [200, true], "a missed call gets a WhatsApp");
  is(h.sent.some((s) => s[0] === "wa" && s[1] === "9876500403"), true, "to the caller's ten-digit number");
  is(h.sent.some((s) => s[0] === "wa" && s[1] === "9989325777" && /Missed call/.test(s[2])), true, "and the team hears about it");
  h.sent.length = 0;
  const m2 = await h.call(exotel, { token: "exo", event: "missed", CallFrom: "09876500403" });
  is([m2.body.why, h.sent.length], ["deduped", 0], "calling back three times does not get three messages");
  h.sent.length = 0;
  const ans = await h.call(exotel, { token: "exo", event: "passthru", CallFrom: "09876500404", DialCallStatus: "completed", DialCallDuration: "95" });
  is([ans.body.note, h.sent.length], ["answered — no message", 0], "an answered call gets nothing");
  const busy = await h.call(exotel, { token: "exo", event: "passthru", CallFrom: "09876500404", DialCallStatus: "busy" });
  is(busy.body.sent, true, "a busy line does");
  const ivr = await h.call(exotel, { token: "exo", event: "ivr", CallFrom: "09876500405", d: "2" });
  const addr = (h.sent.find((s) => s[1] === "9876500405") || [])[2] || "";
  is(/Kasturi Vari Street/.test(addr), true, "pressing 2 sends the address");
  // /r/clinic is a smart link that opens WhatsApp: somebody who rang for the
  // address and tapped "Maps" was sent back into the chat they came from.
  is([/maps\?cid=/.test(addr), /\/r\/clinic/.test(addr)], [true, false], "and a map link that opens a map, not the WhatsApp chat again");

  console.log("\n  — the phone receptionist (Twilio) —");
  delete process.env.TWILIO_AUTH_TOKEN;
  is((await h.call(call, { token: "guess" }, { From: "+919876500406" })).code, 403, "without the secret, no call is answered");
  const greet = await h.call(call, hook, { From: "+919876500406", CallSid: "CA1" }, { headers: { host: "www.dermaluxe.ai" } });
  is([greet.code, /<Gather input="speech"/.test(String(greet.bin))], [200, true], "a call is greeted and listened to");
  is(String(greet.bin).includes("&step=turn"), false, "and the XML it returns is well formed (no bare &)");
  process.env.TWILIO_AUTH_TOKEN = "twilio";
  is((await h.call(call, hook, { From: "+919876500406" }, { headers: { host: "www.dermaluxe.ai", "x-twilio-signature": "forged" }, url: "/api/voice-call?token=hook" })).code, 403, "once Twilio's key is set, a forged signature is refused");
  delete process.env.TWILIO_AUTH_TOKEN;
  claude.push({ reply: "Saturday 5 ki book chesanu andi.", lead: { name: "Kiran", concern: "Hair fall", heat: "hot" }, end: true });
  const turn = await h.call(call, { token: "hook", step: "turn" }, { From: "+919876500406", SpeechResult: "Naa peru Kiran, hair fall, Saturday 5" }, { headers: { host: "www.dermaluxe.ai" } });
  is(/<Hangup\/>/.test(String(turn.bin)), true, "a finished booking ends the call");
  const C = leads().filter((l) => l.type === "phone_call");
  is([C.length, C[0] && C[0].phone, C[0] && C[0].heat], [1, "9876500406", "hot"], "and the caller is a lead, with the number they rang from");
  h.sent.length = 0;
  await h.call(call, { token: "hook", step: "status" }, { From: "+919876500407", CallStatus: "no-answer" });
  await h.call(call, { token: "hook", step: "status" }, { From: "+919876500407", CallStatus: "no-answer" });
  is(h.sent.filter((s) => s[0] === "wa" && s[1] === "9876500407").length, 1, "a call nobody answered gets one WhatsApp, not one per attempt");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nthe other doors behave");
  process.exit(fails ? 1 : 0);
})();
