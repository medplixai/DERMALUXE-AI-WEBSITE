// The desk's PDF of 30 Nov 2026 (owner: "cheyyi"):
//  1. "Ee roju 6" over an empty list — Chrome had typed the owner's number
//     into the search box, and the list was searching for it.
//  2. A ₹49,999 student read "Paid ₹1,52,499": three payments were entered
//     by mistake on top of the real ₹47,500, and nothing could undo them.
//  3. People the AI chatted with were not on the Leads list.
//  5. A discount could only be typed in rupees.
//  6-7. Skin or hair alone is 15 days, both 30 — the card said "1 month".
//  8-9. The chat list showed no dates, and the chat text was small.
// Runs the real academy and chat-lead code against the in-memory store, and
// reads the dashboard for the rest.
process.env.ADMIN_PHONES = "9010427777";
const fs = require("fs");
const path = require("path");
const h = require("./harness.js");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const cfg = { kind: "pg" };
const OWNER = { name: "Owner", phone: "9010427777", role: "owner" };
const DESK = { name: "hemasri", phone: "9876509999", role: "reception" };

(async () => {
  console.log("THE DESK'S PDF, 30 NOV\n");
  const academy = h.load("academy");
  // A signed login, as the dashboard sends; the powers come from h.as().
  const crypto = require("crypto");
  const pl = Buffer.from(JSON.stringify({ p: "9010427777", n: "Owner", r: "owner", e: 0, exp: Date.now() + 86400000 })).toString("base64url");
  const TOKEN = pl + "." + crypto.createHmac("sha256", process.env.STAFF_SECRET).update(pl).digest("hex");
  const A = (b) => h.call(academy, { a: b.a }, b, { headers: { authorization: "Bearer " + TOKEN } });

  console.log("  — no paying more than the fee, and a mistake can be undone —");
  h.as(["*"], OWNER);
  const st = (await A({ a: "create", name: "Hima", phone: "9876500091", course: "skin", paid: 0 })).body.student;
  h.as(["academy.money", "academy.view"], DESK);
  is((await A({ a: "pay", id: st.id, amount: 47500 })).code, 200, "₹47,500 of ₹49,999 is recorded");
  const over = await A({ a: "pay", id: st.id, amount: 47500 });
  is([over.code, /Balance ₹2,499 matrame/.test(over.body.error || "")], [400, true], "a second ₹47,500 is refused: only ₹2,499 is left");
  // As it happened on 19 Nov, before the refusal existed: three wrong entries.
  const raw = JSON.parse(h.run(["GET", `acad:st:${st.id}`]));
  raw.payments.push({ amount: 47500, ts: Date.now(), by: "hemasri" }, { amount: 9999, ts: Date.now(), by: "hemasri" }, { amount: 47500, ts: Date.now(), by: "hemasri" });
  raw.paid = 152499; h.run(["SET", `acad:st:${st.id}`, JSON.stringify(raw)]);
  is((await A({ a: "void", id: st.id, idx: 1, reason: "tappu entry" })).code, 403, "only the owner can cancel a payment");
  h.as(["*"], OWNER);
  is((await A({ a: "void", id: st.id, idx: 1 })).code, 400, "and only with a reason");
  for (const i of [1, 2, 3]) await A({ a: "void", id: st.id, idx: i, reason: "tappuga malli enter chesaru" });
  const fixed = JSON.parse(h.run(["GET", `acad:st:${st.id}`]));
  is([fixed.paid, fixed.payments.length, fixed.payments.filter((p) => p.voided).length], [47500, 4, 3], "the three wrong entries are cancelled: paid is ₹47,500 again, and all four entries are still in the record");
  is((await A({ a: "void", id: st.id, idx: 1, reason: "again" })).code, 400, "an entry cannot be cancelled twice");
  const disc = await A({ a: "pay", id: st.id, amount: 0, discount: 2499, reason: "owner approved" });
  is([disc.code, disc.body.student.fee, disc.body.student.paid, disc.body.student.progress.balance], [200, 47500, 47500, 0], "then the ₹2,499 discount clears it: fee ₹47,500, paid ₹47,500, balance ₹0");
  is(/payment ₹47,500 cancel — tappuga malli enter chesaru/.test(h.run(["LRANGE", "staff:audit", "0", "-1"]).join("\n")), true, "each cancel is in the team audit, with the reason");
  const list = (await A({ a: "list" })).body.students.find((x) => x.id === st.id);
  is([list.payments.length, !!list.payments[1].voided], [4, true], "the students list carries every entry, cancelled ones marked");

  console.log("\n  — every chat is on the list, quietly —");
  const q = h.load("_qualify"), ib = h.load("_inbox"), C = h.load("_chatlead");
  h.load("_notify").leadAlert = async () => {};
  await ib.log(cfg, "9876500092", { dir: "in", text: "Hi" });
  await q.absorb(cfg, "9876500092", {}, { inboundCount: 1, channel: "whatsapp", text: "Hi" });
  const r = await C.ensure(cfg, "9876500092", { profile: "Ravi" });
  const rows = () => h.run(["LRANGE", "dl_leads", "0", "-1"]).map((x) => JSON.parse(x)).filter((l) => l.phone === "9876500092");
  is([r.saved, rows().length, rows()[0].low, rows()[0].heat], [true, 1, true, "cold"], "a chat that only said \"Hi\" is on the list as a quiet row");
  await q.absorb(cfg, "9876500092", { name: "Ravi", problem: "Hair fall", problem_since: "1 year+", intent: "book_now", urgency: "this_week", village: "Eluru" }, { inboundCount: 6, channel: "whatsapp", text: "Repu vastanu" });
  const r2 = await C.ensure(cfg, "9876500092", { profile: "Ravi" });
  is([r2.saved, rows().length, !!rows()[0].low, rows()[0].concern], [true, 1, false, "Hair fall — 1 year+"], "when it becomes a lead, the quiet row is replaced by the real one");
  is((await C.ensure(cfg, "9876500092", {})).had, true, "and it is written once");

  console.log("\n  — the screen —");
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "staff.html"), "utf8");
  is(/<input id="q" type="search" name="dl-lead-find" autocomplete="off"/.test(html), true, "the leads search box is not filled in by the browser");
  is(/Search lo <b>"' \+ esc\(v\) \+ '"<\/b> undi/.test(html) && /data-act="q-clear"/.test(html), true, "an empty list says when a search is hiding it, with a clear button");
  is(/if \(\$\("q"\)\.value\) \$\("q"\)\.value = "";/.test(html), true, "tapping a count tile clears a leftover search");
  is(/function todayPending[^}]*!l\.low/.test(html) && /function untouched[\s\S]{0,200}!l\.low/.test(html), true, "quiet chat rows stay out of Ee roju and Waiting");
  // The dashboard's own helpers, run here.
  const grab = (name) => { const one = html.match(new RegExp("function " + name + "\\([^)]*\\) \\{[^\\n]*\\}(?=\\n)")); if (one) return one[0]; const m = html.match(new RegExp("function " + name + "\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}")); return m ? m[0] : ""; };
  const courseDays = eval("(" + grab("courseDays") + ")"), discAmt = eval("(" + grab("discAmt") + ")");
  is([courseDays("skin"), courseDays("hair"), courseDays("both")], ["15 rojulu", "15 rojulu", "30 rojulu"], "skin 15 days, hair 15 days, skin + hair 30 days");
  is(/esc\(cn\) \+ ' · ' \+ courseDays\(s\.course\)/.test(html) && !/id="stDur"/.test(html), true, "the student card shows days, and the month picker is gone");
  is([discAmt("10%", 49999), discAmt("5%", 99999), discAmt("2,499", 49999), discAmt("", 49999)], [5000, 5000, 2499, 0], "a discount can be typed as a % of the fee, or in rupees");
  is(/data-sact="void"/.test(html) && /function payLines/.test(html), true, "the owner sees each payment with a cancel button");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nthe desk's nine points hold");
  process.exit(fails ? 1 : 0);
})();
