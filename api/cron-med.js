// GET /api/cron-med — every 15 minutes: ask about, and send, medicine reminders.
const guard = require("./_guard.js");
const med = require("./_medplan.js");

module.exports = async (req, res) => {
  const gate = guard.cronAuth(req);
  if (!gate.ok) return res.status(401).json({ error: "unauthorized", note: gate.note });
  const cfg = guard.kvConfig();
  if (!cfg) return res.status(200).json({ ok: true, note: "kv not configured" });
  return res.status(200).json(Object.assign({ ok: true }, await med.tick(cfg, Date.now())));
};
