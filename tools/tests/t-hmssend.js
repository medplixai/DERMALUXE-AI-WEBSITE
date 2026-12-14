// HMS → DermaLuxe's own number: bills, prescriptions, follow-up dates.
process.env.ADMIN_PHONES = "9010427777";
process.env.HMS_SEND_SECRET = "test-secret-test-secret-test-secret";
process.env.WA_CLOUD_TOKEN = "x";
const crypto = require("crypto");
const path = require("path");
const h = require("./harness.js");
const API = process.env.DL_API || path.resolve("api");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
global.fetch = async () => ({ ok: true, json: async () => ({ id: "media1" }) });
const send = h.load("hms-send");
const P = h.load("_promises");
const post = (b, o) => {
  const raw = JSON.stringify(b), ts = String((o && o.ts) || Date.now());
  const sig = "sha256=" + crypto.createHmac("sha256", (o && o.key) || process.env.HMS_SEND_SECRET).update(`${ts}.${raw}`).digest("hex");
  return h.call(send, {}, b, { rawBody: raw, headers: { "x-dl-timestamp": ts, "x-dl-signature": sig } });
};
const tpls = () => h.sent.filter((x) => x[0] === "tpl");
const bill = { id: "bill:1", kind: "bill", phone: "9010427777", name: "Lakshmi", billNo: "DL/1", amount: "1,250", paid: "1,000", balance: "250" };

(async () => {
  console.log("  — only HMS may ask —");
  is((await post(bill, { key: "wrong-key-wrong-key-wrong-key-00" })).code, 401, "a wrong signature is refused");
  is((await post(bill, { ts: Date.now() - 3600000 })).code, 401, "an hour-old request is refused");

  console.log("  — test mode until the owner says live —");
  is((await post(Object.assign({}, bill, { id: "bill:2", phone: "9876543210" }))).body.ok, false, "a patient gets nothing in test mode");
  is((await post(bill)).body.ok, true, "the owner's number gets it");
  is([tpls().length, tpls()[0][2]], [1, "dl_bill_v1"], "as the bill template");
  is((await post(bill)).body.duplicate, true, "a retry is not sent twice");
  is(tpls().length, 1, "still one message");

  console.log("  — live —");
  process.env.HMS_SEND_MODE = "live";
  const pdf = Buffer.from("%PDF-1.4 test").toString("base64");
  const r = await post({ id: "rx:1", kind: "rx", phone: "9876543210", name: "Ravi", visitDate: "12 Dec 2026", pdf });
  is([r.body.ok, tpls()[1][2], tpls()[1][5].documentId], [true, "dl_rx_v1", "media1"], "the prescription goes with its PDF");
  is((await post({ id: "rx:2", kind: "rx", phone: "9876543210", visitDate: "12 Dec", pdf: Buffer.from("MZ").toString("base64") })).code, 400, "only a PDF is taken");
  is((h.run(["LRANGE", "ib:m:9876543210", "0", "9"]) || []).length, 1, "it is in the patient's thread");
  is((h.run(["LRANGE", "ib:list", "0", "9"]) || []).includes("9876543210"), false, "but Chats is not reshuffled");
  is(await P.existingPatient({}, "9876543210"), true, "and the agent knows this is our patient");
  h.run(["SADD", "optout", "9123456789"]);
  is((await post({ id: "fu:1", kind: "followup", phone: "9123456789", date: "20 Dec" })).body.ok, false, "no messages to someone who said no");
  is((await post({ id: "fu:2", kind: "followup", phone: "9876543210" })).code, 400, "a follow-up needs a date");
  console.log(fails ? `${fails} FAILURE(S)` : "HMS sends behave");
})();
