// The leads page, 2 Dec 2026 (owner: "ANNI CHEYYII"): the first load is the
// newest 200 enquiries, and anybody older who was owed a call today — 24
// follow-ups come due, 24 unanswered calls inside their fortnight — was not
// on the call list. The real staff.js, and the dashboard's own counting.
process.env.STAFF_SECRET = "local-test-secret";
process.env.STAFF_OWNERS = "9010427777";
const path = require("path"), crypto = require("crypto"), fs = require("fs");
const h = require("./harness.js");
delete require.cache[path.join(process.env.DL_API, "staff.js")];
const staff = require(path.join(process.env.DL_API, "staff.js"));
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const mk = (o) => { const p = Buffer.from(JSON.stringify(o)).toString("base64url"); return p + "." + crypto.createHmac("sha256", process.env.STAFF_SECRET).update(p).digest("hex"); };
const call = (q) => new Promise((r) => {
  const res = { _c: 200, setHeader() {}, status(c) { this._c = c; return this; }, json(o) { r({ code: this._c, body: o }); return this; }, end() { r({ code: this._c }); return this; } };
  staff({ method: "GET", headers: { authorization: "Bearer " + mk({ p: "9010427777", n: "Owner", r: "owner", e: 0, exp: Date.now() + 86400000 }) }, query: q, body: {} }, res);
});
const D = 86400000, NOW = Date.now();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(NOW));

(async () => {
  console.log("OLDER LEADS OWED A CALL\n");
  h.run(["DEL", "dl_leads"]);
  // Three older ones, then 200 newer on top of them.
  const old = [
    { ts: NOW - 10 * D, phone: "9876504001", name: "Followup due" },
    { ts: NOW - 9 * D, phone: "9876504002", name: "No answer" },
    { ts: NOW - 8 * D, phone: "9876504003", name: "Settled" },
  ];
  for (const l of old) h.run(["LPUSH", "dl_leads", JSON.stringify(Object.assign({ type: "whatsapp", concern: "Hair" }, l))]);
  const key = (l) => `${l.ts}|${l.phone}`;
  h.run(["HSET", "dl_outcome", key(old[0]), "followup"]); h.run(["HSET", "dl_fu", key(old[0]), today]); h.run(["HSET", "dl_status", key(old[0]), "contacted"]);
  h.run(["HSET", "dl_outcome", key(old[1]), "noanswer"]); h.run(["HSET", "dl_status", key(old[1]), "contacted"]);
  h.run(["HSET", "dl_status", key(old[2]), "closed"]);
  for (let i = 0; i < 200; i++) h.run(["LPUSH", "dl_leads", JSON.stringify({ ts: NOW - 5 * D + i * 60000, phone: "98765" + String(10000 + i), name: "New " + i, type: "whatsapp", concern: "Skin" })]);

  const d = (await call({ a: "data" })).body;
  const names = d.leads.filter((l) => l.olderPage).map((l) => l.name).sort();
  is(names, ["Followup due", "No answer"], "the follow-up due today and the unanswered call come with the first load; the closed one does not");
  is([d.leadsPageN, d.leadsMore, d.leadsTotal], [200, true, 203], "the page is still 200 rows, so the next page starts where it should");
  const p2 = (await call({ a: "leads", offset: "200" })).body;
  is((p2.leads || []).map((l) => l.name).sort(), ["Followup due", "No answer", "Settled"], "\"load all\" still brings every older row");

  console.log("\n  — the screen —");
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "staff.html"), "utf8");
  is(/more\.loaded = d\.leadsMore \? Number\(d\.leadsPageN != null \? d\.leadPage \|\| 200/.test(html) && !/Math\.max\(more\.loaded \+ \(j\.leads/.test(html), true, "the next page is counted in rows read, not cards shown");
  is(/\$\("nLeads"\)\.textContent = hot;/.test(html), true, "the Leads badge is the call list's number");
  is(/<span>✅ Clinic ki vacharu<\/span>/.test(html) && /\$\("sDone"\)\.textContent = dn\.length;/.test(html), true, "the visits tile counts visits, with the doctor count under it");
  is(/upAppts\[String\(a\.ph \|\| ""\)\.slice\(-10\) \+ "\|" \+ a\.at\] = 1/.test(html) && /\$\("nAppts"\)\.textContent = upN;/.test(html), true, "one person at one time is one appointment");
  is(/Number\(o\.value\) >= 365 && moreLeft\(\) \? "\+" : ""/.test(html), true, "\"All\" says + while older rows are not loaded");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nnobody owed a call is out of sight");
  process.exit(fails ? 1 : 0);
})();
