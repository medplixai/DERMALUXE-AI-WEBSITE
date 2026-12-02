// A summary of each WhatsApp chat, for the desk (owner, 2 Dec 2026: "chat
// summary kuda a chat ki aa chat ki ivvu").
//
// A chat with the agent runs to forty messages; somebody about to ring the
// patient has thirty seconds. Four lines say what the patient wants, what
// the agent told them, where it stands, and what the desk should do — and one
// short line of it shows on the chat list.
//
// Written by the fast model, kept until the chat moves on: the summary
// carries the time of the last message it read, so an unchanged chat is never
// summarised twice.
//
// KV: ib:sum:<phone> — {upTo, line, points[], ts}, 30 days.
const guard = require("./_guard.js");
const inbox = require("./_inbox.js");

const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);
const KEEP = 30 * 86400;

const PROMPT = `You summarise one WhatsApp chat between a patient and "DermaLuxe Assistant", the AI receptionist of a skin & hair clinic in Eluru, for the clinic's desk staff who will read it in five seconds before calling the patient.

Write in simple Tenglish (Telugu words in English letters), the way the desk talks — English letters only, never Telugu script, even if the chat is in Telugu script. Return JSON only:
{"line": "one line, max 80 characters: who they are and where it stands, e.g. 'Hair fall 1 yr · Pedavegi · Sat 7 PM slot hold, confirm kavali'",
 "points": ["👤 Patient: what they want, how long, where from, anything they worried about or asked (price, pain, results)",
            "🤖 Agent: what the agent told or offered them — tips, treatment explained, slots, anything promised",
            "📍 Ippudu: where it stands now — booked / slot held / thinking / went quiet / said no / waiting for our reply",
            "👉 Desk: the one thing staff should do next, concretely (call and confirm X time, answer the price question, send location...)"],
 "flags": ["short warnings, only if true: 'agent promised a call', 'patient asked price', 'patient upset', 'same message repeated', 'emergency', 'not a patient (job/sales)'"]}

Facts only from the chat; never invent a time, a price or a name. Every point under 160 characters.`;

// The answer is JSON, but not always whole: twice on 2 Dec it was cut short
// or carried a stray quote. Whatever can be read is kept — the line and each
// point that is a complete string.
function extractJson(text) {
  const t = String(text || "").replace(/```json|```/g, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) {
    const whole = parse(t.slice(a, b + 1), null) || parse(t.slice(a, b + 1).replace(/\r?\n/g, " "), null);
    if (whole) return whole;
  }
  const flat = t.replace(/\r?\n/g, " ");
  const str = (m) => { try { return JSON.parse('"' + m + '"'); } catch (e) { return m; } };
  const line = flat.match(/"line"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (!line) return null;
  const pts = [], pm = flat.match(/"points"\s*:\s*\[([^\]]*)/);
  if (pm) for (const m of pm[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)) pts.push(str(m[1]));
  return { line: str(line[1]), points: pts, flags: [] };
}

async function read(cfg, phone) {
  return parse(((await guard.kvCommand(cfg, ["GET", `ib:sum:${ten(phone)}`]).catch(() => ({}))) || {}).result || "", null);
}
async function readMany(cfg, phones) {
  if (!phones.length) return {};
  const r = await guard.kvCommand(cfg, ["MGET"].concat(phones.map((p) => `ib:sum:${ten(p)}`))).catch(() => ({}));
  const out = {};
  ((r && r.result) || []).forEach((v, i) => { const x = parse(v, null); if (x) out[ten(phones[i])] = x; });
  return out;
}

// Summarise if the chat has moved since the last summary. `force` rewrites it.
async function make(cfg, phone, opts) {
  const ph = ten(phone);
  if (!cfg || ph.length !== 10 || !process.env.ANTHROPIC_API_KEY) return null;
  const t = await inbox.thread(cfg, ph);
  const msgs = (t.msgs || []).filter((m) => m && m.text);
  if (msgs.length < 2) return null;
  const upTo = Number(msgs[msgs.length - 1].ts) || 0;
  const old = await read(cfg, ph);
  if (old && old.upTo >= upTo && !(opts && opts.force)) return old;
  const lines = msgs.slice(-40).map((m) => `${m.dir === "in" ? "PATIENT" : m.by === "ai" ? "AGENT" : "STAFF " + m.by}: ${String(m.text).replace(/\s+/g, " ").slice(0, 300)}`).join("\n");
  const name = (t.meta && t.meta.name) || "";
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: process.env.AI_FAST_MODEL || "claude-sonnet-5", max_tokens: 1200, system: PROMPT,
      messages: [{ role: "user", content: `Patient's WhatsApp name: ${name || "unknown"}. Today (Eluru): ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.\n\n${lines}` }] }),
  });
  if (!r.ok) { if (r.status !== 200) await require("./_notify.js").aiFailed(r).catch(() => {}); throw new Error("chat summary: model " + r.status); }
  const data = await r.json();
  const text = ((data.content || []).find((x) => x.type === "text") || {}).text || "";
  const p = extractJson(text);
  if (!p || !p.line) throw new Error("chat summary: unreadable answer");
  const out = {
    upTo, ts: Date.now(),
    line: String(p.line).replace(/\s+/g, " ").slice(0, 100),
    points: (Array.isArray(p.points) ? p.points : []).map((x) => String(x).replace(/\s+/g, " ").slice(0, 220)).filter(Boolean).slice(0, 5),
    flags: (Array.isArray(p.flags) ? p.flags : []).map((x) => String(x).slice(0, 60)).filter(Boolean).slice(0, 4),
  };
  await guard.kvCommand(cfg, ["SET", `ib:sum:${ph}`, JSON.stringify(out), "EX", String(KEEP)]).catch(() => {});
  return out;
}

// The hourly job keeps today's moving chats summarised, a few at a time, so
// the list has a line for each before anybody opens them.
async function sweep(cfg, opts) {
  const max = (opts && opts.max) || 10, until = opts && opts.until;
  const t0 = Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) + "T00:00:00+05:30");
  const rows = (await inbox.threads(cfg, 120)).filter((t) => Number(t.ts) >= t0 && (t.inCount || 0) >= 1);
  const have = await readMany(cfg, rows.map((t) => t.phone));
  let made = 0;
  for (const t of rows) {
    if (made >= max || (until && Date.now() > until)) break;
    const s = have[ten(t.phone)];
    if (s && s.upTo >= Number(t.ts)) continue;
    // A model that is down stops the sweep; one answer that cannot be read
    // only skips that chat (2 Dec: one unreadable answer ended the hour's run).
    try { if (await make(cfg, t.phone)) made++; } catch (e) { console.error("chatsum:", e && e.message); if (/model \d/.test(String(e && e.message))) break; }
  }
  return { made };
}

module.exports = { make, read, readMany, sweep, extractJson };
