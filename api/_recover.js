// Answer the people the agent could not answer.
//
// When the model is down or the account runs dry, patients get the holding
// reply (FALLBACK_REPLY) instead of an answer, and nothing ever goes back for
// them: the agent only speaks when a webhook arrives, and their message has
// come and gone. This finds those chats in the inbox and answers the
// patient's own last message properly. Deliberately conservative: never over
// a person who took the chat, never after STOP, never outside WhatsApp's
// 24-hour window (Meta would refuse the text), never at night, and each chat
// is tried once.
const guard = require("./_guard.js");
const inbox = require("./_inbox.js");
const facts = require("./_facts.js");
const notify = require("./_notify.js");

const HOLD = facts.FALLBACK_REPLY.slice(0, 60);
// The line a Call tap sends by itself ("… hemasri ippudu call chestunnaru") —
// not an answer to anything the patient asked.
const HEADS_UP = /ippudu call chestunnaru/i;
const ACK = /^\s*(ok+|okay|okey|k|sare|sari|thanks?|thank\s*you|tq|ty|👍|🙏|ok\s*(sir|andi|madam|mam))[\s.!🙏👍😊]*$/i;
const GRACE_MS = 10 * 60000;
const isHold = (t) => String(t || "").slice(0, 60) === HOLD;

// `ctx` is the work three jobs would otherwise each do for themselves: the
// same 200 inbox rows, and the same opt-out list. Read once by the caller and
// handed round; read here only when nobody handed anything over.
async function findStranded(cfg, hoursBack, ctx) {
  const out = [];
  const since = Date.now() - (hoursBack || 30) * 3600000;
  const rows = (ctx && ctx.rows) || await inbox.threads(cfg, 200);
  const optSet = ctx && ctx.optout;
  for (const t of rows) {
    if (!t.ts || t.ts < since) continue;
    if (t.human) continue;
    // Only the messages. `inbox.thread` would also fetch this thread's meta
    // and its human flag — both already in the row above — which is three
    // round trips per chat where one will do.
    const mr = await guard.kvCommand(cfg, ["LRANGE", `ib:m:${t.phone}`, "0", "199"]).catch(() => ({}));
    const msgs = ((mr && mr.result) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean).reverse();
    let li = -1; for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].dir === "in") { li = i; break; }
    if (li < 0) continue;
    const lastIn = msgs[li];
    // what we sent after their last message — by position, since a reply can share its millisecond
    const after = msgs.slice(li + 1).filter((m) => m.dir === "out");
    // answered by anything that was not the holding line or the Call tap's
    // automatic heads-up — the desk in words, or the agent once it recovered
    if (after.some((m) => !isHold(m.text) && !HEADS_UP.test(String(m.text || "")))) continue;
    // Nothing went back at all: the reply died on the way. On 7 Dec "what is
    // the cost of a Hair Transplant?" ran past the 60-second limit and the
    // patient heard nothing; only the desk's "calling you now" followed, and
    // until then this job passed such chats by. A few minutes' grace, so a
    // reply still being written is not answered twice, and a bare "ok" or
    // "thanks" needs no answer.
    if (!after.some((m) => isHold(m.text))) {
      if (Date.now() - (Number(lastIn.ts) || 0) < GRACE_MS) continue;
      if (!String(lastIn.text || "").trim() || ACK.test(String(lastIn.text))) continue;
    }
    if (optSet ? optSet.has(t.phone) : await guard.setHas(cfg, "optout", t.phone)) continue;
    out.push({ phone: t.phone, name: t.name || "", lastIn, msgs, windowOpen: Date.now() - lastIn.ts < 24 * 3600000 - 120000 });
  }
  return out.sort((a, b) => a.lastIn.ts - b.lastIn.ts);
}

// `until` is an absolute deadline in ms. The caller runs inside a function
// Vercel kills at a fixed wall-clock time, and being killed here means every
// job AFTER this one — the evening report, the key sweep — never runs at all.
// So this stops between chats and says it stopped.
async function run(cfg, max, until, ctx) {
  const res = { found: 0, answered: 0, skippedClosed: 0, failed: 0, quiet: false, stopped: false, left: 0 };
  if (!cfg || process.env.WA_AGENT_ENABLED !== "1" || !process.env.ANTHROPIC_API_KEY) return res;
  const hour = new Date(Date.now() + 330 * 60000).getUTCHours();
  res.quiet = hour >= 21 || hour < 8;
  const all = await findStranded(cfg, 30, ctx);
  res.found = all.length;
  const open = all.filter((s) => s.windowOpen);
  res.skippedClosed = all.length - open.length;
  if (res.quiet) return res;
  const wa = require("./whatsapp.js");
  const todo = open.slice(0, max || 20);
  for (let i = 0; i < todo.length; i++) {
    const s = todo[i];
    if (until && Date.now() > until) { res.stopped = true; res.left = todo.length - i; break; }
    const once = await guard.kvCommand(cfg, ["SET", `recov:${s.phone}:${s.lastIn.ts}`, "1", "NX", "EX", "172800"]).catch(() => ({}));
    if (!once || !once.result) continue;
    try {
      // History without our holding lines: leaving them in teaches the model
      // that "staff will reply" is how this conversation goes.
      const clean = s.msgs.filter((m) => !(m.dir === "out" && isHold(m.text)));
      const hist = [];
      for (let i = 0; i < clean.length - 1; i++) {
        const m = clean[i], n = clean[i + 1];
        if (m.dir === "in" && n.dir === "out") { hist.push({ u: m.text, a: n.text }); i++; }
      }
      const out = await wa.askClaude(hist.slice(-8), s.lastIn.text, s.name, "[The patient wrote this earlier and got no proper answer — answer it now, warmly, no apology longer than a few words] ");
      // Through the editor, like every other reply. On 29 Nov this path sent
      // "Happy Mobiles ekkuresi" — and it is the one road out of the agent
      // where a treatment price would not have been taken out.
      const checked = await require("./_lint.js").check(cfg, out, s.lastIn.text, clean.filter((m) => m.dir === "out").slice(-3).map((m) => m.text), { profileName: s.name, channel: "wa" }).catch(() => out);
      let reply = String((checked && checked.reply) || "").trim();
      // The same hard price block the live agent runs after its editor: this
      // path skipped it, so a recovered transplant chat would have lost the
      // package price the live one may say, and any other chat kept a price
      // the live one would cut.
      try {
        const patientSaid = clean.filter((m) => m.dir === "in").slice(-8).map((m) => m.text || "").join(" ");
        if (!/academy|course/i.test(patientSaid)) {
          const lint = require("./_lint.js"), prices = require("./_prices.js");
          const pol = await prices.load(cfg);
          const allow = prices.allowSet(pol);
          const ht = /transplant|graft|\bfue\b|\bdhi\b/i.test(reply + " " + s.lastIn.text) || require("./_goal.js").HT.test(patientSaid);
          if (ht) for (const n of lint.htAllowed()) allow.add(n);
          const fee = !ht && pol.mode !== "none" && pol.consult ? pol.consult : 0;
          const cut = lint.stripTreatmentPrices(reply, { allow, fee, htAmounts: ht });
          if (cut.removed.length) reply = String(cut.reply || "").trim();
        }
      } catch (e) { console.error("recover: price block", e && e.message); }
      if (!reply || isHold(reply)) { res.failed++; continue; }
      const ok = await notify.sendWa(s.phone, reply);
      if (!ok) { res.failed++; continue; }
      await inbox.log(cfg, s.phone, { dir: "out", text: reply, by: "ai", via: "recovered" });
      res.answered++;
      await new Promise((r) => setTimeout(r, 1200));   // spaced, so a burst does not read as spam to Meta
    } catch (e) { res.failed++; console.error("recover:", s.phone, e && e.message); }
  }
  return res;
}

module.exports = { findStranded, run, isHold };
