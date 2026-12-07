// Two SETs of one key at the same moment (owner, 7 Dec: "409 error kuda fix
// cheyyi"). The store's SET deletes and inserts, so the second of two
// simultaneous writes met the first's row: duplicate key, a 409 from the
// database, logged as an error from 4 Nov to 7 Dec. The real _guard.js runs
// here against a stubbed database that answers the way Supabase did.
const path = require("path");
const API = process.env.DL_API;
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const DUP = '{"code":"23505","details":"Key (k)=(gplace:writeurl) already exists.","hint":null,"message":"duplicate key value violates unique constraint \\"kv_pkey\\""}';
let answers = [], calls = 0;
global.fetch = async () => { calls++; const a = answers.shift() || { ok: true, body: "\"OK\"" };
  return { ok: a.ok, status: a.ok ? 200 : 409, text: async () => a.body, json: async () => JSON.parse(a.body) }; };
const errs = []; const realErr = console.error; console.error = (...a) => errs.push(a.join(" "));
const guard = require(path.join(API, "_guard.js"));
const cfg = { kind: "pg", url: "https://db.example", key: "k" };

(async () => {
  answers = [{ ok: false, body: DUP }, { ok: true, body: "\"OK\"" }]; calls = 0; errs.length = 0;
  const r1 = await guard.kvCommand(cfg, ["SET", "gplace:writeurl", "https://x"]);
  is([r1.result, calls, errs.length], ["OK", 2, 0], "a plain SET that clashes is tried once more and goes through, with no error logged");

  answers = [{ ok: false, body: DUP }]; calls = 0; errs.length = 0;
  const r2 = await guard.kvCommand(cfg, ["SET", "dp:done:2026-12-07", "1", "NX", "EX", "90000"]);
  is([r2.result, r2.error, calls, errs.length], [null, undefined, 1, 0], "SET NX that clashes is simply 'already there' — no retry, no error");

  answers = [{ ok: false, body: DUP }, { ok: false, body: DUP }]; calls = 0; errs.length = 0;
  const r3 = await guard.kvCommand(cfg, ["SET", "k", "v"]);
  is([!!r3.error, calls, errs.length], [true, 2, 1], "if the second try clashes too, it is reported as before");

  answers = [{ ok: false, body: '{"code":"57014","message":"canceling statement due to statement timeout"}' }]; calls = 0; errs.length = 0;
  const r4 = await guard.kvCommand(cfg, ["SET", "k", "v"]);
  is([!!r4.error, calls], [true, 1], "any other database error is not retried and still reported");

  answers = [{ ok: false, body: DUP }]; calls = 0;
  is(!!(await guard.kvCommand(cfg, ["HSET", "h", "f", "v"])).error, true, "only SET is treated this way");

  console.error = realErr;
  console.log(fails ? `\n${fails} FAILURE(S)` : "\nall good");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error = realErr; console.error(e); process.exit(1); });
