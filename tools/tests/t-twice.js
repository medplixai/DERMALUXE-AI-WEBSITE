// What the chats of 30 Nov 2026 showed (owner: "cheyyi"):
//  1. Three voice notes in four seconds got three replies, each opening
//     "Namaste… mee problem cheppandi"; two photos got two analyses.
//  2. A second message landing a second before a reply went out got a
//     second reply on top of it.
//  3. "Wednesday, 3 December" — 3 December 2026 is a Thursday.
//  4. "I'm not interested" and "don't disturb me" stayed on the nudge list.
//  5. "Repu evening slot hold chesanu" with no time fixed and nothing booked.
//  6. A name given after the slot was held never reached the desk's list.
//  7. "I will tell you later" was nudged an hour and a half later.
//  8. "Vastanu" tapped twice sent the confirmation card twice.
// Runs the real code with Meta, the model and transcription stubbed.
process.env.WA_MERGE_MS = "80";
process.env.WA_PHOTO_WAIT_MS = "1500";
process.env.WA_PHOTO_STEP_MS = "30";
process.env.WA_VOICE_STEP_MS = "40";
process.env.WA_AI_RETRY_MS = "0";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

process.env.ADMIN_PHONES = "9010427777";
process.env.WA_WEBHOOK_TOKEN = "hook"; process.env.WA_CLOUD_TOKEN = "cloud"; process.env.WA_PHONE_ID_ALLOWLIST = "111";
process.env.WA_AGENT_ENABLED = "1"; process.env.ANTHROPIC_API_KEY = "test";

(async () => {
  const stub = (n, e) => { const p = path.join(API, n); require.cache[p] = { id: p, filename: p, loaded: true, exports: e }; };
  stub("_admin.js", { isAdmin: () => false, handle: async () => null, fmtIst: () => "Mon 7 PM" });
  stub("_hr.js", { handle: async () => null });
  stub("_clinic.js", { forwardLead: async () => ({ attempted: false }) });
  // Each voice note says what its media id says; the first one is slow, as
  // a long note is.
  stub("_voice.js", { VOICE_CTX: "", stripForTts: (s) => s, synthesize: async () => null,
    transcribe: async (b64) => { const w = Buffer.from(b64, "base64").toString(); if (w === "aud1") await new Promise((r) => setTimeout(r, 250)); return "heard " + w; } });
  const pushes = [];
  stub("_push.js", { enabled: () => true, notifyCap: async (cfg, cap, p) => { pushes.push(p); return { ok: true }; }, send: async () => ({ ok: true }) });

  const asked = [];
  let reply = { reply: "Sare andi 🙏", lead: null }, slow = 0;
  global.fetch = async (url, opt) => {
    const u = String(url);
    if (u.includes("api.anthropic.com")) {
      const body = String((opt && opt.body) || "");
      if (/You fix one WhatsApp reply/.test(body)) return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "ok" }] }) };
      asked.push(body);
      if (slow) await new Promise((r) => setTimeout(r, slow));
      return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(reply) }] }) };
    }
    const mm = u.match(/graph\.facebook\.com\/v21\.0\/(aud\d|img\d)/);
    if (mm) return { ok: true, status: 200, json: async () => ({ url: "https://lookaside.example/" + mm[1], mime_type: mm[1].startsWith("aud") ? "audio/ogg" : "image/jpeg", file_size: 10 }) };
    const lm = u.match(/lookaside\.example\/(\w+)/);
    if (lm) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(Buffer.from(lm[1])).buffer };
    return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
  };
  const wa = h.load("whatsapp");
  let mid = 0;
  const post = (from, msg) => new Promise((resolve) => {
    const res = { _c: 200, setHeader() {}, status(c) { this._c = c; return this; }, json(o) { resolve({ code: this._c, body: o }); return this; }, send() { resolve({ code: this._c }); return this; }, end() { resolve({ code: this._c }); return this; } };
    wa({ method: "POST", headers: {}, query: { token: "hook" }, body: { object: "whatsapp_business_account", entry: [{ changes: [{ value: {
      metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Lakshmi" } }],
      messages: [Object.assign({ id: "wamid.tw" + (++mid), from: "91" + from }, msg)] } }] }] } }, res);
  });
  const say = (from, text) => post(from, { type: "text", text: { body: text } });
  const voice = (from, id) => post(from, { type: "audio", audio: { id } });
  const photo = (from, id) => post(from, { type: "image", image: { id } });
  const outs = (ph) => h.run(["LRANGE", `ib:m:${ph}`, "0", "-1"]).map((x) => JSON.parse(x)).filter((m) => m.dir === "out");
  const lastUser = (b) => { try { const m = JSON.parse(b).messages.slice(-1)[0]; return typeof m.content === "string" ? m.content : JSON.stringify(m.content); } catch (e) { return ""; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  console.log("  — one reply, not three —");
  asked.length = 0;
  const v1 = voice("9876500501", "aud1"); await wait(20);
  const v2 = voice("9876500501", "aud2"); await wait(20);
  const v3 = voice("9876500501", "aud3");
  await Promise.all([v1, v2, v3]);
  is(outs("9876500501").length, 1, "three voice notes together get one reply");
  is(["heard aud1", "heard aud2", "heard aud3"].every((w) => lastUser(asked[asked.length - 1]).includes(w)), true, "and that reply heard all three");

  asked.length = 0;
  const p1 = photo("9876500502", "img1"); await wait(10);
  const p2 = photo("9876500502", "img2");
  await Promise.all([p1, p2]);
  is(outs("9876500502").length, 1, "two photos together get one analysis");

  // A second message lands while the first reply is being written and
  // checked: the first stays quiet, the second answers both.
  // The booking writes and the price list take a second in the real store;
  // here the price list is made slow, and the second message lands in it.
  const P = require(path.join(API, "_prices.js")); const realLoad = P.load; let slowPrice = 300;
  P.load = async (...x) => { if (slowPrice) await wait(slowPrice); return realLoad(...x); };
  asked.length = 0;
  const a = say("9876500503", "Juttu thagguthundhi"); await wait(200);
  const b = say("9876500503", "Back side velipothundhi");
  await Promise.all([a, b]); slowPrice = 0;
  is(outs("9876500503").length, 1, "a message that lands while a reply is on its way gets one reply between them");

  console.log("\n  — the right day —");
  const F = require(path.join(API, "_facts.js"));
  const realNow = Date.now;
  Date.now = () => Date.UTC(2026, 10, 30, 16, 19);   // Mon 30 Nov 2026, 9:49 PM Eluru
  const ctx = F.nowIstCtx();
  Date.now = realNow;
  is(/Thu 3 Dec/.test(ctx) && /Wed 2 Dec/.test(ctx) && /Sun 6 Dec \(closed\)/.test(ctx), true, "the agent is given each coming date with its weekday: 3 Dec is a Thursday, 6 Dec a closed Sunday");

  console.log("\n  — a no is a no —");
  const L = require(path.join(API, "_lint.js"));
  is(["I’m not interested", "I’m not interested in", "After Surgery overall my experience in dermaluxe google review istanu don't disturb me"].map((t) => !!L.asksToStop(t)), [true, true, true], "\"not interested\" and \"don't disturb me\" are a stop");
  is(["not interested in surgery, PRP chestara?", "Vadhu", "Interested"].map((t) => !!L.asksToStop(t)), [false, false, false], "\"not interested in surgery\" is a question about something else, and a bare \"Vadhu\" is not a stop");
  await say("9876500504", "I’m not interested");
  is(h.run(["SMEMBERS", "optout"]).includes("9876500504"), true, "and the patient comes off the nudges");

  console.log("\n  — no hold without a time —");
  reply = { reply: "Sare andi 🙏 ivala rest teeskondi. Repu Tuesday evening first slot mee peruna hold chesanu.", lead: null };
  await say("9876500505", "Repu evening");
  const held = outs("9876500505").slice(-1)[0].text;
  is(/hold chesanu/.test(held), false, "\"hold chesanu\" with no time in it is not sent");
  is(/Exact time okati cheppandi/.test(held) && /rest teeskondi/.test(held), true, "the rest stays, and the patient is asked for the time");
  reply = { reply: "*Repu 6:00 PM* slot meeku hold chesanu — mana team call chesi confirm chestundi 🙏", lead: null };
  await say("9876500506", "Repu 6:00 PM");
  is(/hold chesanu/.test(outs("9876500506").slice(-1)[0].text), true, "with a time, it goes as written");

  console.log("\n  — the name reaches the desk —");
  h.run(["DEL", "appt:q"]);
  h.run(["LPUSH", "appt:q", JSON.stringify({ ph: "9876500507", name: "", label: "DJ (WhatsApp peru)", at: Date.now() + 2 * 86400000, concern: "Hair", by: "AI agent" })]);
  reply = { reply: "Thanks Chandra sekhar garu 🙏", lead: { name: "Chandra sekhar", concern: "Hair fall" } };
  await say("9876500507", "Chandra sekhar");
  const ap = h.run(["LRANGE", "appt:q", "0", "-1"]).map((x) => JSON.parse(x)).filter((x) => x.ph === "9876500507");
  is([ap.length, ap[0] && ap[0].name, ap[0] && ap[0].label], [1, "Chandra", undefined], "a name given after the hold goes onto the held slot");

  console.log("\n  — later means later —");
  const R = require(path.join(API, "_reengage.js"));
  const t0 = Date.now() - 2 * 3600000;
  const rows = [
    { phone: "9876500508", lastDir: "out", lastIn: t0, ts: t0 + 60000, lastInText: "I will tell you later" },
    { phone: "9876500509", lastDir: "out", lastIn: t0, ts: t0 + 60000, lastInText: "Hair fall" },
  ];
  const c = await R.candidates({ kind: "pg" }, { rows, optout: new Set() });
  is(c.map((x) => x.phone), ["9876500509"], "\"I will tell you later\" is not nudged that day; the other chat is");

  console.log("\n  — one confirmation —");
  h.run(["LPUSH", "appt:q", JSON.stringify({ ph: "9876500510", name: "Varaprasad", at: Date.now() + 86400000, concern: "Hair", by: "AI agent" })]);
  await post("9876500510", { type: "button", button: { text: "Vastanu", payload: "Vastanu" } });
  await post("9876500510", { type: "button", button: { text: "Vastanu", payload: "Vastanu" } });
  is(outs("9876500510").filter((m) => /Confirmed!/.test(m.text)).length, 1, "\"Vastanu\" tapped twice sends the confirmation once");

  console.log("\n  — the desk hears about a reschedule —");
  pushes.length = 0;
  reply = { reply: "Sure 🙏 kinda times lo okati select cheyandi.", lead: null };
  await post("9876500510", { type: "button", button: { text: "Reschedule", payload: "Reschedule" } });
  is(pushes.some((p) => /Reschedule/.test(p.title)), true, "a Reschedule tap tells the desk at once");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\none message, one answer");
  process.exit(fails ? 1 : 0);
})();
