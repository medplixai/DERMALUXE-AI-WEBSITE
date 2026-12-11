// The photographs patients send on WhatsApp.
//
// Until 11 Dec they were read by the agent and thrown away: the chat showed
// "[📷 photo]" and nobody could see what had been sent. On 7 Dec a patient
// sent a picture with the word "Paid" and there was nothing to check it
// against; scalp and skin photos were lost to the desk the same way.
//
// The bytes go through the clinical photo store (encrypted, private), are
// shown only to staff who may read the chat, and are deleted after 90 days,
// the same time the chat itself is kept.
//
// KV:
//   ib:ph:<phone>:<ts>   the record for the message at that time (90 days)
//   ib:phx               every photo kept, oldest first, for the deletion
const crypto = require("crypto");
const guard = require("./_guard.js");

const KEEP = 90 * 86400;
const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const ten = (p) => String(p || "").replace(/\D/g, "").slice(-10);
const store = () => require("./_photo-store.js");

// `media` is what whatsapp.js's fetchMedia returns: {base64, mime}.
async function keep(cfg, phone, ts, media) {
  const ph = ten(phone);
  if (!cfg || ph.length !== 10 || !ts || !media || !media.base64) return false;
  const id = "ib" + crypto.randomBytes(15).toString("hex");
  const where = await store().put(cfg, id, Buffer.from(media.base64, "base64"), { ttl: KEEP });
  const rec = Object.assign({ id, type: media.mime || "image/jpeg", ts }, where);
  await guard.kvCommand(cfg, ["SET", `ib:ph:${ph}:${ts}`, JSON.stringify(rec), "EX", String(KEEP)]);
  await guard.kvCommand(cfg, ["RPUSH", "ib:phx", JSON.stringify({ ts, id, store: rec.store, path: rec.path, url: rec.url })]);
  return true;
}

async function read(cfg, phone, ts) {
  const r = await guard.kvCommand(cfg, ["GET", `ib:ph:${ten(phone)}:${Number(ts) || 0}`]).catch(() => ({}));
  const rec = parse((r && r.result) || "", null);
  if (!rec) return null;
  return { type: rec.type, buf: await store().get(cfg, rec.id, rec) };
}

// Photos older than the chat are deleted, a batch at a time.
async function sweep(cfg, now) {
  const old = (now || Date.now()) - KEEP * 1000;
  const r = await guard.kvCommand(cfg, ["LRANGE", "ib:phx", "0", "49"]).catch(() => ({}));
  let n = 0;
  for (const raw of ((r && r.result) || [])) {
    const x = parse(raw, null);
    if (x && x.ts >= old) break;
    if (x) await store().del(cfg, x.id, x).catch((e) => console.error("chatphoto: delete", e && e.message));
    await guard.kvCommand(cfg, ["LREM", "ib:phx", "1", raw]).catch(() => {});
    n++;
  }
  return n;
}

module.exports = { keep, read, sweep, KEEP };
