// The owner's dashboard: what came in, where it is leaking, and what to do
// about it now — on one screen (owner, 2 Dec 2026: "oka dashboard … em
// vachhayi em cheyyali … full dashboard undali").
//
// Everything else in the app is a list of one kind of thing. This reads all
// of them at once and answers four questions:
//
//   1. Today so far — leads, ad chats, slots, visits, money — against
//      yesterday and the week's daily average, so a slow day is visible by
//      noon, not in the weekly report.
//   2. The funnel over seven days (lead → reached → slot → came) against the
//      seven before, and which step lost the most. The 2 Dec check found the
//      leak by hand (unconfirmed AI slots: 18 of 28 did not come); this finds
//      it every time the screen is opened.
//   3. What to do now — every list that has somebody waiting on the clinic,
//      ranked by what it costs to leave it, each with the screen to fix it on.
//   4. Whether the machinery is running: the AI agent, the ads, the
//      database, WhatsApp delivery.
//
// Nothing is estimated and nothing new is recorded: the numbers are counted
// from the same rows the desk and the agent already write, so this screen
// cannot disagree with the lists it points to.
const guard = require("./_guard.js");

const DAY = 86400000, H = 3600000;
const parse = (s, d) => { try { return JSON.parse(s); } catch (e) { return d; } };
const d10 = (s) => String(s || "").replace(/\D/g, "").slice(-10);
const istDay = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
const dayStart = (ts) => Date.parse(istDay(ts) + "T00:00:00+05:30");
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const NOANS = /ettaledu|switch ?off|not answering|not reachable/i;
const isAuto = (n) => require("./_notes.js").isAuto(n);

function cameOf(a) {
  const st = String(a.status || "");
  return !a.ns && st !== "noshow" && st !== "cancelled" && (a.v || st === "done" || st === "arrived");
}
const noShow = (a) => a.ns || a.status === "noshow";
const byAgent = (a) => !a.by || a.by === "AI agent";

async function scanAdRefs(cfg) {
  const keys = [];
  let cursor = "0", rounds = 0;
  do {
    const r = await guard.kvCommand(cfg, ["SCAN", cursor, "MATCH", "ad:ref:*", "COUNT", "500"]).catch(() => ({}));
    const v = (r && r.result) || [];
    cursor = Array.isArray(v) ? String(v[0]) : "0";
    for (const k of (Array.isArray(v) && Array.isArray(v[1]) ? v[1] : [])) keys.push(k);
  } while (cursor !== "0" && ++rounds < 20);
  const out = new Map();
  for (let i = 0; i < keys.length; i += 200) {
    const part = keys.slice(i, i + 200);
    const r = await guard.kvCommand(cfg, ["MGET"].concat(part)).catch(() => ({}));
    ((r && r.result) || []).forEach((v, j) => { const x = parse(v, null); if (x) out.set(d10(part[j]), x); });
  }
  return out;
}

// One row per person: their newest enquiry, with the earliest time they came.
function people(leads) {
  const by = new Map();
  for (const l of leads) {
    if (l.low || l.type === "job") continue;
    const ph = d10(l.phone);
    const k = ph || l.key;
    const prev = by.get(k);
    if (!prev) by.set(k, Object.assign({}, l, { first: l.ts }));
    else { prev.first = Math.min(prev.first, l.ts); if (l.ts > prev.ts) Object.assign(prev, l, { first: prev.first }); }
  }
  return [...by.values()];
}

const reached = (l) => l.status !== "new" || (l.notes || []).some((n) => !isAuto(n));
const realNotes = (l) => (l.notes || []).filter((n) => !isAuto(n));

async function build(cfg, nowMs) {
  const now = nowMs || Date.now();
  const t0 = dayStart(now), y0 = t0 - DAY, w0 = t0 - 7 * DAY, p0 = t0 - 14 * DAY;
  const staff = require("./staff.js");

  const [page, aq, ad, adRefs, kv, team] = await Promise.all([
    // The whole book (870 rows on 2 Dec): with 400, follow-ups and no-answers
    // older than a fortnight's leads were missing and the dashboard said 18
    // follow-ups where the call list said 25.
    staff.leadPage(cfg, 0, 900),
    guard.kvCommand(cfg, ["LRANGE", "appt:q", "0", "399"]).catch(() => ({})),
    guard.kvCommand(cfg, ["LRANGE", "appt:done", "0", "499"]).catch(() => ({})),
    scanAdRefs(cfg).catch(() => new Map()),
    guard.kvCommand(cfg, ["MGET", "ad:last", "ai:down", "health:last", `wa:dlv:${istDay(now)}:delivered`, `wa:dlv:${istDay(now)}:failed`]).catch(() => ({})),
    require("./_queue.js").teamDay(cfg).catch(() => []),
  ]);
  const [adLast, aiDown, healthLast, waOk, waBad] = ((kv && kv.result) || []);
  const leads = (page && page.leads) || [];
  const ppl = people(leads);
  const open = ((aq && aq.result) || []).map((s) => parse(s, null)).filter((a) => a && a.ph && a.at);
  const done = ((ad && ad.result) || []).map((s) => parse(s, null)).filter((a) => a && a.ph && a.at);
  const allAppts = open.concat(done);
  const slotPh = new Set(allAppts.map((a) => d10(a.ph)));
  const camePh = new Set(allAppts.filter(cameOf).map((a) => d10(a.ph)));
  const fromAd = (l) => adRefs.has(d10(l.phone));

  // ---- 1. today, against yesterday and the week ---------------------------
  const inDay = (ts, a) => ts >= a && ts < a + DAY;
  // "Leads" on a day is everyone with a number who wrote that day — the Leads
  // screen's "Ivala leads" tile, so the two never disagree (2 Dec: 12 here,
  // 18 there; this counted only first-time enquirers).
  const wroteOn = (a) => { const seen = new Map(); for (const l of leads) { const ph = d10(l.phone); if (ph && l.type !== "job" && inDay(Number(l.ts) || 0, a)) seen.set(ph, l); } return [...seen.values()]; };
  const dayCounts = (a) => {
    const lp = wroteOn(a);
    return {
      leads: lp.length,
      adLeads: lp.filter(fromAd).length,
      slots: allAppts.filter((x) => inDay(Number(x.ts) || 0, a)).length,
      came: allAppts.filter((x) => cameOf(x) && inDay(x.at, a)).length,
      noshow: allAppts.filter((x) => noShow(x) && inDay(x.at, a)).length,
    };
  };
  const today = dayCounts(t0), yday = dayCounts(y0);
  const week = { leads: 0, adLeads: 0, slots: 0, came: 0, noshow: 0 };
  for (let i = 1; i <= 7; i++) { const c = dayCounts(t0 - i * DAY); for (const k in week) week[k] += c[k]; }
  const avg = {}; for (const k in week) avg[k] = Math.round((week[k] / 7) * 10) / 10;

  // Money: today, yesterday and the last seven days, from the bills.
  let money = null;
  try {
    const m = require("./money.js");
    const days = []; for (let i = 0; i <= 7; i++) days.push(istDay(t0 - i * DAY + 12 * H));
    const cols = await Promise.all(days.map((d) => m.collection(cfg, d).catch(() => ({ collected: 0 }))));
    money = { any: cols.some((c) => (c.count || 0) > 0 || (c.collected || 0) > 0), today: cols[0].collected || 0, yday: cols[1].collected || 0, week: cols.slice(1).reduce((s, c) => s + (c.collected || 0), 0), byMode: cols[0].byMode || null };
    money.avg = Math.round(money.week / 7);
  } catch (e) { money = null; }

  // Fourteen days of leads and visits, for the trend.
  const trend = [];
  for (let i = 13; i >= 0; i--) { const a = t0 - i * DAY, c = dayCounts(a); trend.push({ day: istDay(a + 12 * H), leads: c.leads, ad: c.adLeads, came: c.came }); }

  // ---- 2. the funnel, this week against last ------------------------------
  const funnel = (a, b) => {
    const lp = ppl.filter((l) => l.first >= a && l.first < b && l.phone);
    const r = lp.filter(reached), s = lp.filter((l) => slotPh.has(d10(l.phone))), c = lp.filter((l) => camePh.has(d10(l.phone)));
    return { leads: lp.length, reached: r.length, slot: s.length, came: c.length };
  };
  const fNow = funnel(w0, now), fPrev = funnel(p0, w0);
  const steps = [["reached", "leads", "Lead → call/chat lo reach"], ["slot", "reached", "Reach → slot fix"], ["came", "slot", "Slot → clinic ki vacharu"]];
  const funnelRows = steps.map(([to, from, label]) => ({ step: to, label, now: pct(fNow[to], fNow[from]), prev: pct(fPrev[to], fPrev[from]) }));
  // The weakest step: the lowest rate, with a fall from last week weighing in.
  let leak = null;
  for (const r of funnelRows) {
    if (r.now == null) continue;
    const score = r.now - Math.max(0, (r.prev || r.now) - r.now);
    if (!leak || score < leak.score) leak = Object.assign({ score }, r);
  }

  // Slots the agent held, by whether the desk confirmed them (21 days).
  const past21 = done.filter((a) => a.at >= t0 - 21 * DAY && a.at < now && byAgent(a) && (cameOf(a) || noShow(a)));
  const conf = past21.filter((a) => a.cf), unconf = past21.filter((a) => !a.cf);
  const confirmEffect = {
    confirmed: conf.length, confirmedCame: conf.filter(cameOf).length,
    unconfirmed: unconf.length, unconfirmedCame: unconf.filter(cameOf).length,
  };

  // ---- 3. what to do now ----------------------------------------------------
  const todo = [];
  // Ranked by what each kind of item costs to leave, not by how many there
  // are: on 2 Dec 52 no-answers sat above 11 slots waiting for their confirm
  // call, because the weight was multiplied by the count.
  const add = (key, n, text, why, tab, weight, list) => { if (n > 0) todo.push({ key, n, text, why, tab, weight, list: (list || []).slice(0, 5) }); };
  const nm = (x) => String(x.name || x.label || "Patient").replace(/\s*\(WhatsApp peru\)/i, "").slice(0, 28);
  const when = (ts) => new Date(ts).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", hour: "numeric", minute: "2-digit" });

  const toConfirm = open.filter((a) => a.at > now && !a.cf && (!a.status || a.status === "booked") && byAgent(a)).sort((a, b) => a.at - b.at);
  add("confirm", toConfirm.length, "AI ichina slots ki confirm call", `Confirm chesinavi ${confirmEffect.confirmed ? pct(confirmEffect.confirmedCame, confirmEffect.confirmed) + "%" : "anni"} vacharu, cheyyanivi ${confirmEffect.unconfirmed ? pct(confirmEffect.unconfirmedCame, confirmEffect.unconfirmed) + "%" : "—"} matrame`, "leads", 10,
    toConfirm.map((a) => `${nm(a)} · ${when(a.at)}`));

  // Leads nobody on the staff has called or written a note on. Until 7 Dec
  // this counted only the last 24 hours, so a lead left alone for a day fell
  // off the dashboard as if it had been dealt with: 30 Nov – 6 Dec, 38 leads
  // with a number were never touched (owner, 7 Dec: "staff contact avvani
  // leads kuda app lo chupinchali"). Now a week, oldest first.
  const age = (ms) => (ms >= DAY ? `${Math.floor(ms / DAY)} rojulu` : `${Math.max(1, Math.round(ms / H))} gantalu`);
  const waiting = ppl.filter((l) => l.phone && l.status === "new" && !realNotes(l).length && !l.optedOut && now - l.ts > H && now - l.ts < 7 * DAY && !slotPh.has(d10(l.phone)) && !/^academy/i.test(String(l.concern || "")));
  add("waiting", waiting.length, "Staff contact cheyyani leads (gata 7 rojulu)", "Evaru call cheyyaledu, note raayaledu — mundu call chesina lead lo booking chala ekkuva", "leads", 8,
    waiting.sort((a, b) => a.ts - b.ts).map((l) => `${nm(l)} · ${age(now - l.ts)}`));

  const unmarked = open.filter((a) => a.at < now - H && (!a.status || a.status === "booked")).sort((a, b) => a.at - b.at);
  add("unmarked", unmarked.length, "Time ayipoyina appointments — vacharo ledo mark cheyyali", "Mark cheyyakapothe ye ad nunchi patients vastunnaro lekka tappu", "leads", 4,
    unmarked.map((a) => `${nm(a)} · ${when(a.at)}`));

  // The call list's own rules (staff.html callWhy), so the two numbers match:
  // "ettaledu" comes back the next day for a fortnight, or three hours later
  // the same day up to twice; a lead holding an unconfirmed agent slot is
  // counted under the confirm calls, not here.
  const confirmPh = new Set(toConfirm.map((a) => d10(a.ph)));
  const lastTouch = (l) => Math.max(Number(l.lastCall) || 0, Number(l.touched) || 0);
  const noAnsToday = (l) => (l.notes || []).filter((n) => Number(n.ts) >= t0 && NOANS.test(String(n.text || ""))).length;
  const hourIst = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(new Date(now)));
  const callable = (l) => l.phone && !l.optedOut && (l.status === "new" || l.status === "contacted") && !confirmPh.has(d10(l.phone)) && !/^academy/i.test(String(l.concern || ""));
  const retry = ppl.filter((l) => {
    if (!callable(l) || l.outcome !== "noanswer" || now - (Number(l.ts) || 0) >= 14 * DAY) return false;
    const last = lastTouch(l);
    if (last >= t0) return noAnsToday(l) < 2 && now - last >= 3 * H && hourIst < 20;
    return true;
  });
  add("retry", retry.length, "Ettaledu — malli call cheyyali", "Okka sare try chesi vadilesinavi chala unnayi", "leads", 3,
    retry.map((l) => nm(l)));

  const fuToday = ppl.filter((l) => callable(l) && l.outcome === "followup" && l.fu && l.fu <= istDay(now) && lastTouch(l) < t0);
  add("followup", fuToday.length, "Ivala follow-up cheyyalsinavi", "Vaallu ivala call cheyyamannaru", "leads", 5, fuToday.map((l) => nm(l)));

  const rebook = done.filter((a) => noShow(a) && a.at > now - 7 * DAY && !open.some((o) => d10(o.ph) === d10(a.ph) && o.at > now));
  const rebookPh = [...new Map(rebook.map((a) => [d10(a.ph), a])).values()];
  add("rebook", rebookPh.length, "Raani vaallu (7 rojulu) — kotha slot ivvaledu", "Okasari slot teesukunnavaallu malli book avvadaniki ekkuva chance", "appts", 2,
    rebookPh.map((a) => `${nm(a)} · ${when(a.at)}`));

  // Chats the agent has written in today that nobody on the desk has read
  // (owner, 2 Dec: "staff kuda chats chadavali agent em matladindho").
  let toRead = [];
  try {
    // Today's and yesterday's, the window the Chats screen's 👀 filter uses.
    const th = (await require("./_inbox.js").threads(cfg, 150)).filter((t) => t.lastBy === "ai" && Number(t.lastOut || 0) >= t0 - DAY);
    if (th.length) {
      const rd = await guard.kvCommand(cfg, ["MGET"].concat(th.map((t) => `ib:rd:${t.phone}`))).catch(() => ({}));
      toRead = th.filter((t, i) => { const r = parse((((rd && rd.result) || [])[i]) || "", null); return !r || Number(r.ts) < Number(t.lastOut); });
    }
  } catch (e) {}
  add("read", toRead.length, "AI matladina chats (ivala + ninna) — staff chadavaledu", "Agent em cheppindo telisthene call lo correct ga matladagalam", "inbox", 1.5, toRead.map((t) => nm(t)));

  try {
    const due = await require("./package.js").due(cfg, 0);
    add("sessions", due.length, "Ivala sitting due unna packages", "Sitting miss aithe result, payment rendu aagutayi", "patients", 2, due.map((p) => `${p.name || p.phone} · ${p.treatment || ""}`));
  } catch (e) {}
  try {
    const st = require("./stock.js"), items = await st.all(cfg);
    const low = items.filter((i) => st.isLow(i));
    add("stock", low.length, "Stock takkuva unna items", "Ayipothe treatment aagutundi", "stock", 1, low.map((i) => i.name));
  } catch (e) {}

  // The machinery.
  const health = [];
  if (aiDown) health.push({ level: "bad", text: "AI agent aagipoyindi — Anthropic credits / limit chudandi", since: Number(aiDown) || 0 });
  else health.push({ level: "ok", text: "AI agent nadustondi" });
  const adMs = Number(adLast) || 0;
  if (!adMs) health.push({ level: "warn", text: "Ad chats inka lekkapettaledu" });
  else {
    const hrs = Math.floor((now - adMs) / H);
    // Quiet in the daytime is the alarm; a quiet night is normal.
    const daytimeQuiet = now - Math.max(adMs, t0 + 9 * H) >= 3 * H;
    const quiet = hrs >= 3 && daytimeQuiet;
    health.push({ level: quiet ? "bad" : hrs >= 3 ? "warn" : "ok", text: hrs < 1 ? "Ads nunchi chats vastunnayi (gantalo)" : `Chivari ad chat ${hrs} gantala kritham${hrs >= 3 ? " — ads balance chudandi" : ""}`, since: adMs });
  }
  const hl = Number(healthLast) || 0;
  health.push(now - hl < 2 * H ? { level: "ok", text: "Database, hourly jobs saripotunnayi" } : { level: "bad", text: "Hourly job " + (hl ? Math.round((now - hl) / H) + " gantala nunchi nadavaledu" : "nadavaledu") });
  const ok = Number(waOk) || 0, bad = Number(waBad) || 0;
  if (ok || bad) health.push({ level: bad > Math.max(3, ok * 0.1) ? "warn" : "ok", text: `Ivala WhatsApp: ${ok} cherayi${bad ? `, ${bad} cheraledu` : ""}` });
  if (health.some((x) => x.level === "bad")) todo.push({ key: "health", n: 1, text: "System lo samasya — kinda 'System' chudandi", why: health.filter((x) => x.level === "bad").map((x) => x.text).join(" · "), tab: "", weight: 100, list: [] });

  todo.sort((a, b) => b.weight - a.weight || b.n - a.n);

  // ---- ads, by the ad that brought them (14 days) ---------------------------
  // One row per post: the same Instagram post boosted twice is two ads to
  // Meta and one ad to the owner. A slot or a visit counts for the ad only if
  // it was booked after the chat the ad brought.
  const apptsOf = new Map();
  for (const a of allAppts) { const ph = d10(a.ph); if (!apptsOf.has(ph)) apptsOf.set(ph, []); apptsOf.get(ph).push(a); }
  const adsBy = new Map();
  for (const [ph, r] of adRefs) {
    if (!r || r.src !== "ad" || Number(r.ts) < p0) continue;
    const name = String(r.body || r.headline || r.ad || "Ad").replace(/\*+/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
    const k = name.toLowerCase().replace(/[^a-z0-9\u0c00-\u0c7f]+/g, "").slice(0, 40) || r.ad;
    const row = adsBy.get(k) || { ad: r.ad, name, chats: 0, slot: 0, came: 0, last: 0 };
    row.chats++; row.last = Math.max(row.last, Number(r.ts) || 0);
    const after = (apptsOf.get(ph) || []).filter((a) => (Number(a.ts) || a.at) >= Number(r.ts) - 2 * H);
    if (after.length) row.slot++;
    if (after.some(cameOf)) row.came++;
    adsBy.set(k, row);
  }
  const ads = [...adsBy.values()].sort((a, b) => b.came - a.came || b.slot - a.slot || b.chats - a.chats).slice(0, 8)
    .map((r) => Object.assign(r, { slotRate: pct(r.slot, r.chats), cameRate: pct(r.came, r.chats) }));

  // Where the week's leads came from.
  const wk = ppl.filter((l) => l.first >= w0);
  const srcName = (l) => fromAd(l) ? "Ads" : /instagram|ig_comment/.test(String(l.type || "")) ? "Instagram" : /fb|messenger/.test(String(l.type || "")) ? "Facebook" : /web|site|form/.test(String(l.type || l.src || "")) ? "Website" : /walk|desk|manual/.test(String(l.type || l.src || "")) ? "Desk / walk-in" : "WhatsApp (direct)";
  const srcMap = {};
  for (const l of wk) { const s = srcName(l); const r = srcMap[s] || (srcMap[s] = { src: s, leads: 0, slot: 0, came: 0 }); r.leads++; if (slotPh.has(d10(l.phone))) r.slot++; if (camePh.has(d10(l.phone))) r.came++; }
  const sources = Object.values(srcMap).sort((a, b) => b.leads - a.leads);

  // What people asked about this week.
  const concern = {};
  for (const l of wk) {
    const c = String(l.concern || "").toLowerCase();
    const k = /transplant|\bht\b|graft/.test(c) ? "Hair transplant" : /hair|juttu|baldness|dandruff/.test(c) ? "Hair" : /laser|removal|waxing|shav/.test(c) ? "Laser hair removal" : /acne|pimple|mosimal/.test(c) ? "Acne / pimples" : /pigment|tan|dark spot|melasma|glow|facial|skin/.test(c) ? "Skin / glow" : /academy|course|training/.test(c) ? "Academy" : c ? "Vere" : "Cheppaledu";
    concern[k] = (concern[k] || 0) + 1;
  }
  const concerns = Object.entries(concern).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n);

  // ---- the sentences ---------------------------------------------------------
  const say = [];
  const vs = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);
  const hourNow = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(new Date(now)));
  const dayShare = Math.min(1, Math.max(0.05, (hourNow - 8) / 13));   // most leads come 9 AM – 9 PM
  if (avg.leads) {
    const expect = Math.round(avg.leads * dayShare);
    if (hourNow >= 11 && today.leads < expect * 0.6) say.push({ level: "bad", text: `Ivala ippati varaku ${today.leads} leads — ee time ki sagatuna ${expect} ravali. Ads / balance chudandi.` });
    else if (hourNow >= 11 && today.leads > expect * 1.3) say.push({ level: "ok", text: `Ivala manchi roju: ${today.leads} leads, ee time ki sagatuna ${expect}.` });
  }
  if (confirmEffect.unconfirmed >= 5) say.push({ level: confirmEffect.unconfirmedCame / confirmEffect.unconfirmed < 0.5 ? "bad" : "info", text: `AI slots: confirm call chesinavi ${confirmEffect.confirmedCame}/${confirmEffect.confirmed} vacharu, cheyyanivi ${confirmEffect.unconfirmedCame}/${confirmEffect.unconfirmed} matrame. ${toConfirm.length ? toConfirm.length + " slots ki ippude call cheyyandi." : ""}` });
  if (leak && leak.now != null) say.push({ level: leak.now < 40 ? "bad" : "info", text: `Ee varam ekkuva leak: "${leak.label}" — ${leak.now}%${leak.prev != null ? ` (gata varam ${leak.prev}%)` : ""}.` });
  const best = ads.filter((a) => a.chats >= 3).sort((a, b) => (b.cameRate || 0) - (a.cameRate || 0) || (b.slotRate || 0) - (a.slotRate || 0))[0];
  const worst = ads.filter((a) => a.chats >= 5 && !a.came && !a.slot)[0];
  if (best && (best.came || best.slot)) say.push({ level: "ok", text: `Best ad (14 rojulu): "${best.name.slice(0, 40)}…" — ${best.chats} chats, ${best.slot} slots, ${best.came} vacharu.` });
  if (worst) say.push({ level: "warn", text: `"${worst.name.slice(0, 40)}…" — ${worst.chats} chats, okka slot kuda raaledu. Budget taggiddama?` });
  if (retry.length >= 10) say.push({ level: "warn", text: `${retry.length} mandi call ettaledu, inka malli try cheyyaledu.` });
  const lw = vs(fNow.leads, fPrev.leads);
  if (lw != null && Math.abs(lw) >= 20) say.push({ level: lw < 0 ? "warn" : "ok", text: `Ee varam leads ${fNow.leads} — gata varam kante ${Math.abs(lw)}% ${lw < 0 ? "takkuva" : "ekkuva"}.` });

  return {
    ts: now, day: istDay(now),
    today, yday, avg, money, trend,
    funnel: { now: fNow, prev: fPrev, rows: funnelRows, leak: leak ? { step: leak.step, label: leak.label, now: leak.now, prev: leak.prev } : null },
    confirmEffect, todo, health, ads, sources, concerns, say,
    team: await (async () => {
      const rows = (team || []).map((t) => ({ name: t.name, role: t.role, phone: d10(t.phone), called: t.called, untouched: t.untouched, booked: t.booked, assigned: t.assigned, read: 0 }));
      try {
        const r = rows.length ? await guard.kvCommand(cfg, ["MGET"].concat(rows.map((t) => `ib:rdc:${istDay(now)}:${t.phone}`))) : {};
        rows.forEach((t, i) => { t.read = Number((((r && r.result) || [])[i]) || 0); });
      } catch (e) {}
      return rows.map((t) => { delete t.phone; return t; });
    })(),
  };
}

module.exports = { build, people, cameOf };
