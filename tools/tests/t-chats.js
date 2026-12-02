// The Chats screen, 2 Dec 2026 (owner: "INBOX KI CHATS ANI MARCHU … eroju
// chats enni … staff kuda chats chadavali … chat summary … a chat ki aa chat
// ki"). The real inbox endpoint and summary writer, with the model stubbed.
process.env.ANTHROPIC_API_KEY = "test";
const path = require("path"), fs = require("fs");
const h = require("./harness.js");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

(async () => {
  console.log("CHATS\n");
  const cfg = { kind: "pg" };
  const ib = h.load("_inbox");
  let asked = 0;
  global.fetch = async (url, opt) => {
    asked++;
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify({ line: "Hair fall 1 yr · Pedavegi · Sat 7 PM slot hold", points: ["👤 Patient: hair fall", "🤖 Agent: tips, slot", "📍 Ippudu: slot hold", "👉 Desk: confirm call"], flags: ["patient asked price"] }) }] }) };
  };
  await ib.log(cfg, "9876505001", { dir: "in", text: "Hair fall undi", name: "Ravi" });
  await ib.log(cfg, "9876505001", { dir: "out", text: "Sat 7 PM hold chesanu", by: "ai" });
  await ib.log(cfg, "9876505002", { dir: "in", text: "Hi" });
  await ib.log(cfg, "9876505002", { dir: "out", text: "Namaste", by: "hemasri" });

  console.log("  — today, in numbers —");
  const inbox = h.load("inbox");
  h.as(["inbox.view", "inbox.reply"], { name: "hemasri", phone: "9876509996", role: "reception" });
  const l1 = (await h.call(inbox, { a: "list" })).body;
  is([l1.today.people, l1.today.newChats, l1.today.msgsIn, l1.today.ai, l1.today.staff], [2, 2, 2, 1, 1], "two wrote, both new today, two messages in, one AI reply, one staff reply");

  console.log("\n  — who has read what the agent said —");
  const row = (l, p) => l.threads.find((t) => t.phone === p);
  is([row(l1, "9876505001").toRead, !!row(l1, "9876505002").toRead, l1.counts.toRead], [true, false, 1], "the chat the agent answered is to read; the one staff answered is not");
  await h.call(inbox, { a: "thread", phone: "9876505001" });
  is(row((await h.call(inbox, { a: "list" })).body, "9876505001").toRead, true, "the screen's own refresh does not count as reading");
  await h.call(inbox, { a: "thread", phone: "9876505001", seen: "1" });
  const l2 = (await h.call(inbox, { a: "list" })).body;
  is([row(l2, "9876505001").toRead, row(l2, "9876505001").readBy.by], [false, "hemasri"], "opened by hemasri: read, and by whom");
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  await h.call(inbox, { a: "thread", phone: "9876505001", seen: "1" });
  is(h.run(["GET", `ib:rdc:${day}:9876509996`]), "1", "and counts once towards her chats read today, however often she opens it");
  await new Promise((r) => setTimeout(r, 5));
  await ib.log(cfg, "9876505001", { dir: "out", text: "Location idhe", by: "ai" });
  is(row((await h.call(inbox, { a: "list" })).body, "9876505001").toRead, true, "the agent writes again: to read again");

  console.log("\n  — the summary —");
  const s1 = (await h.call(inbox, { a: "summary", phone: "9876505001" })).body;
  is([s1.sum.points.length, s1.sum.flags[0], asked], [4, "patient asked price", 1], "four lines and a warning, from one model call");
  await h.call(inbox, { a: "summary", phone: "9876505001" });
  is(asked, 1, "an unchanged chat is not summarised twice");
  is(row((await h.call(inbox, { a: "list" })).body, "9876505001").sum, "Hair fall 1 yr · Pedavegi · Sat 7 PM slot hold", "the list shows the summary line");
  await ib.log(cfg, "9876505001", { dir: "in", text: "Ok vastanu" });
  await h.call(inbox, { a: "summary", phone: "9876505001" });
  is(asked, 2, "a chat that moved is summarised again");
  const sw = await h.load("_chatsum").sweep(cfg, { max: 5 });
  is([sw.made, asked], [1, 3], "the hourly sweep writes the ones missing (the other chat), not the one already done");

  const CS = h.load("_chatsum");
  const cut = CS.extractJson('{"line": "Hair fall · Eluru", "points": ["👤 Patient: hair fall", "🤖 Agent: slot off');
  is([cut.line, cut.points.length], ["Hair fall · Eluru", 1], "a summary answer cut short still gives its line and its whole points");

  console.log("\n  — the agent review that showed raw JSON (30 Nov) —");
  const R = h.load("_review");
  const broken = '{"score": 72, "summary": "Price questions anni owner rule prakaram handle chesaru — treatment price evaru cheppaledu · Pedda problem: duplicate messages", "findings": [{"phone": "1234", "who": "Ravi", "severity": "high", "issue": "same slot twice", "fix": "one message"}, {"phone": "99", "who": "X", "issue": "cut off here';
  const p = R.extractJson(broken);
  is([p.score, /^Price questions/.test(p.summary), p.findings.length], [72, true, 1], "a cut-off answer still gives its score, summary and the findings that are whole");

  console.log("\n  — the screen —");
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "staff.html"), "utf8");
  is(/data-t="inbox" id="inboxTab"><span>Chats<\/span>/.test(html) && /inbox:"Chats"/.test(html), true, "the tab is called Chats");
  is(/data-ibf="read"/.test(html) && /id="ibToday"/.test(html) && /id="ibSum"/.test(html), true, "a 👀 Chadavali filter, today's numbers and the summary box");
  is(/"&seen=1"/.test(html), true, "opening a chat by hand marks it read; the 8-second refresh does not");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nthe chats can be read, counted and summed up");
  process.exit(fails ? 1 : 0);
})();
