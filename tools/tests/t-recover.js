// The hourly job answers patients the agent never answered (owner, 7 Dec
// 2026, "cheyyi"). At 11:47 that day "what is the cost of a Hair Transplant?"
// ran past the sixty-second limit and nothing went back; the only message
// after it was the desk's automatic "calling you now", and the recovery job
// looked only for chats that had been sent the holding line.
process.env.WA_AGENT_ENABLED = "1"; process.env.ANTHROPIC_API_KEY = "test";
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API || path.resolve("api");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

// Noon in Eluru, so the job is not in its quiet hours; the clock is moved by hand.
const realNow = Date.now;
const noon = Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) + "T12:00:00+05:30");
let at = noon - 20 * 60000;
Date.now = () => at;

let replyText = "";
const p = path.join(API, "whatsapp.js");
require.cache[p] = { id: p, filename: p, loaded: true, exports: { askClaude: async () => ({ reply: replyText }) } };
const recover = require(path.join(API, "_recover.js"));
const inbox = require(path.join(API, "_inbox.js"));
const cfg = { kind: "pg" };
const sentTo = (ph) => h.sent.filter((s) => s[0] === "wa" && String(s[1]).endsWith(ph)).map((s) => s[2]);

(async () => {
  const HEADS = "Namaste garu 🙏 DermaLuxe by Medicare (📞 99591 34666) nunchi hemasri ippudu call chestunnaru — teliyani number ayina lift cheyandi 😊";
  // A: the reply died; the desk's Call tap followed.
  await inbox.log(cfg, "9000000001", { dir: "in", text: "Hi, what is the cost of a Hair Transplant?" });
  at += 60000; await inbox.log(cfg, "9000000001", { dir: "out", text: HEADS, by: "hemasri" });
  // B: the reply died, nothing after it.
  await inbox.log(cfg, "9000000002", { dir: "in", text: "Pimples ki treatment undaa?" });
  // C: answered by the agent.
  await inbox.log(cfg, "9000000003", { dir: "in", text: "Hair fall" });
  await inbox.log(cfg, "9000000003", { dir: "out", text: "Hair fall entakalam nundi undi andi?", by: "ai" });
  // D: only "ok" — needs no answer.
  await inbox.log(cfg, "9000000004", { dir: "in", text: "Ok andi" });
  // E: a staff member wrote in words after the Call tap.
  await inbox.log(cfg, "9000000005", { dir: "in", text: "Laser cost?" });
  await inbox.log(cfg, "9000000005", { dir: "out", text: HEADS, by: "hemasri" });
  await inbox.log(cfg, "9000000005", { dir: "out", text: "Mee number reach avvatledu, working number ivvandi", by: "hemasri", via: "text" });
  // F: written two minutes ago — its reply may still be on the way.
  at = noon - 2 * 60000;
  await inbox.log(cfg, "9000000006", { dir: "in", text: "Dark spots ki em cheyali?" });

  at = noon;
  replyText = "Namaste 🙏 FUE hair transplant package *₹59,999 all-inclusive* — up to 3,000 grafts, 6 January varaku. Scalp assessment ki ye time kudurutundi?";
  const found = (await recover.findStranded(cfg, 30)).map((s) => s.phone.slice(-1)).sort();
  is(found, ["1", "2"], "the two chats nobody answered are found — not the answered one, the bare 'ok', the one the desk wrote in, or the one still being answered");

  const r = await recover.run(cfg, 20);
  is(r.answered, 2, "both are answered");
  is(/₹59,999/.test(sentTo("0001")[0] || ""), true, "the transplant question gets the package price, as the live agent would say it");
  is(sentTo("0004").length + sentTo("0005").length + sentTo("0006").length + sentTo("0003").length, 0, "nobody else is written to");

  const again = await recover.run(cfg, 20);
  is(again.answered, 0, "and the next hour nobody is answered twice");

  // A made-up treatment price in a recovered reply is cut, as in the live agent.
  at = noon + 3600000;
  await inbox.log(cfg, "9000000007", { dir: "in", text: "Laser hair removal full body entha?" });
  at = noon + 3600000 + 20 * 60000;
  replyText = "Full body laser ₹45,000 andi. Doctor chusi exact plan cheptaru — ye time kudurutundi?";
  await recover.run(cfg, 20);
  is(/45,000/.test(sentTo("0007")[0] || "x45,000"), false, "a made-up treatment price in a recovered reply is taken out");

  // A reply running late goes as written: the rewrite is another model call
  // the sixty seconds may not have room for.
  Date.now = realNow;
  const lint = require(path.join(API, "_lint.js"));
  let calls = 0; const f0 = global.fetch; global.fetch = async () => { calls++; throw new Error("no network"); };
  const long = { reply: "Sare andi 🙏 " + "Hair fall ki chala karanalu untayi. ".repeat(30) + "Ye time kudurutundi?" };
  const late = await lint.check(null, long, "hair fall", [], { deadline: Date.now() - 1 });
  is([late.reply === long.reply, calls], [true, 0], "a reply past the deadline is sent as written, with no second model call");
  global.fetch = f0;

  console.log(fails ? `\n    ${fails} FAILURE(S)` : "");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
