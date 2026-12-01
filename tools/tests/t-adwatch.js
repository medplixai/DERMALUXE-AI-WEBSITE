// The ads went quiet on 27 Nov 2026 (prepaid balance ran out) and nobody knew
// for three days. The owner now hears about it on WhatsApp (owner: "cheyyi").
// Runs the real watcher against the in-memory store, with Eluru times.
process.env.ADMIN_PHONES = "9010427777";
const fs = require("fs");
const path = require("path");
const h = require("./harness.js");
let fails = 0;
const is = (got, want, what) => { const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++; console.log(`  ${ok ? "ok " : "✗  "} ${what}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const at = (s) => Date.parse(s + "+05:30");   // Eluru time

(async () => {
  console.log("ADS GONE QUIET\n");
  const W = h.load("_adwatch");
  const D = (now, last, mark) => W.decide(at(now), last ? at(last) : 0, mark).alert;
  is(D("2026-11-27T14:00:00", "2026-11-27T12:30:00"), false, "an hour and a half without an ad chat is nothing");
  is(D("2026-11-27T15:45:00", "2026-11-27T12:30:00"), true, "three daytime hours without one: the owner is told");
  is(D("2026-11-28T10:15:00", "2026-11-27T21:30:00"), false, "a quiet night does not count: next morning at 10 it is not yet an alarm");
  is(D("2026-11-28T12:15:00", "2026-11-27T21:30:00"), true, "but by noon with nothing since 9 AM, it is");
  is(D("2026-11-28T22:00:00", "2026-11-28T12:00:00"), false, "no WhatsApp alerts at night");
  is(D("2026-12-02T12:00:00", "2026-11-27T12:00:00"), false, "ads off for more than three days were switched off on purpose: no more alerts");
  is(D("2026-11-28T12:00:00", ""), false, "no ad chat ever recorded: nothing to compare with");

  const last = at("2026-11-27T12:30:00");
  const m1 = { last, n: 1, at: at("2026-11-27T15:45:00") };
  is(W.decide(at("2026-11-27T18:15:00"), last, m1).alert, false, "told once: not again the same day");
  is(W.decide(at("2026-11-28T12:15:00"), last, m1).alert, true, "still quiet the next day: one reminder");
  is(W.decide(at("2026-11-29T12:15:00"), last, { last, n: 2, at: at("2026-11-28T12:15:00") }).alert, false, "after two, it stops");
  is(W.decide(at("2026-11-30T16:00:00"), at("2026-11-30T12:30:00"), m1).alert, true, "a new silence after the ads came back is reported afresh");

  console.log("\n  — the message reaches the owner —");
  const sent = [];
  h.load("_notify").teamSend = async (cfg, to, text) => { sent.push({ to, text }); return true; };
  const cfg = { kind: "pg" };
  h.run(["SET", "ad:last", String(last)]);
  const r1 = await W.run(cfg, at("2026-11-27T15:45:00"));
  const r2 = await W.run(cfg, at("2026-11-27T16:45:00"));
  is([r1.alert, r1.sent, r2.alert, sent.length, sent[0] && sent[0].to], [true, 1, false, 1, "9010427777"], "one WhatsApp to the owner, not one every hour");
  is(/prepaid balance aipoyindi/.test(sent[0].text) && /12:30 pm/i.test(sent[0].text), true, "it says when the last ad chat came and what to check");

  console.log("\n  — wired in —");
  const api = (f) => fs.readFileSync(path.join(process.env.DL_API, f), "utf8");
  is(/if \(ref\.src === "ad"\) await guard\.kvCommand\(cfg, \["SET", "ad:last"/.test(api("whatsapp.js")), true, "every chat from a paid ad (not an organic post) moves ad:last");
  is(/require\("\.\/_adwatch\.js"\)\.run\(cfg\)/.test(api("cron-followup.js")), true, "the hourly job runs the watcher");

  console.log(fails ? `\n${fails} FAILURE(S)` : "\nthe owner hears when the ads stop");
  process.exit(fails ? 1 : 0);
})();
