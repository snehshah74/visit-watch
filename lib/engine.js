'use strict';
// A configurable "did it work this week" engine. It reads an export (CSV, TSV, pipe or semicolon), sorts every row into one of
// five outcome classes, and compares this week with the three weeks before, per customer, workflow and sub-segment.
// Inside the code, a row is called a "call", the three levels are customer / workflow / payer, and the outcome classes are
// completed / handoff / failed / noanswer / other. Each company's domain.js gives those names its own words.
function make(cfg) {
  const U = cfg.unit; // ['edit', 'edits']
  const MAP = {}; Object.entries(cfg.syn).forEach(([k, v]) => v.split(' ').forEach(w => (MAP[w] = MAP[w] || k)));
  const norm = h => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');
  function detectDelim(lines) {
    let best = ',', score = 0;
    for (const d of [',', '\t', '|', ';']) {
      const counts = lines.slice(0, 25).map(l => l.split(d).length).sort((a, b) => a - b);
      const mode = counts[Math.floor(counts.length / 2)]; const same = counts.filter(c => c === mode).length / counts.length;
      const sc = mode > 1 ? same * Math.min(mode, 30) : 0; if (sc > score) { score = sc; best = d; }
    }
    return best;
  }
  function records(text, delim) {
    const out = []; let f = [], cur = '', q = false, line = 1, start = 1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else { if (ch === '\n') line++; cur += ch; } continue; }
      if (ch === '"' && cur === '') { q = true; continue; }
      if (ch === delim) { f.push(cur); cur = ''; continue; }
      if (ch === '\r') continue;
      if (ch === '\n') { f.push(cur); if (!(f.length === 1 && f[0].trim() === '')) out.push({ f, line: start }); f = []; cur = ''; line++; start = line; continue; }
      cur += ch;
    }
    if (cur !== '' || f.length) { f.push(cur); if (!(f.length === 1 && f[0].trim() === '')) out.push({ f, line: start }); }
    return out;
  }
  function when(s) {
    s = String(s || '').trim(); if (!s) return null; let m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(s))) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s))) return Date.UTC(+m[3], +m[1] - 1, +m[2], +(m[4] || 0), +(m[5] || 0));
    return null;
  }
  const DAY = 864e5, dayStr = ms => new Date(ms).toISOString().slice(0, 10), startOfDay = ms => Math.floor(ms / DAY) * DAY;
  function outcomeOf(v) { const s = String(v || '').toLowerCase(); for (const [cls, re] of cfg.outcomes) if (re.test(s)) return cls; return 'other'; }
  const OUTCOME_LABEL = cfg.labels;
  const reached = s => s.completed + s.handoff + s.failed + s.other;
  const rate = s => (reached(s) ? s.completed / reached(s) : null);
  const blank = () => ({ calls: 0, completed: 0, handoff: 0, failed: 0, noanswer: 0, other: 0, secs: 0, doneSecs: 0, amt: 0, failAmt: 0 });
  function tally(s, c) { s.calls++; s[c.outcome]++; s.secs += c.secs; s.amt += c.amt; if (c.outcome === 'completed') s.doneSecs += c.secs; if (c.outcome === 'failed') s.failAmt += c.amt; }
  function zDrop(a, na, b, nb) { if (!na || !nb) return 0; const p = (a * na + b * nb) / (na + nb); const se = Math.sqrt(p * (1 - p) * (1 / na + 1 / nb)); return se ? (a - b) / se : 0; }
  const playbook = r => { const s = String(r || '').toLowerCase(); const hit = cfg.playbook.find(p => p[0].test(s)); return hit ? hit[1] : cfg.playbookDefault; };
  const pct = x => (x == null ? 'n/a' : Math.round(x * 100) + '%');
  const low = s => String(s).replace(/^[A-Z](?![A-Z])/, c => c.toLowerCase());
  const money = n => '$' + Math.round(n).toLocaleString('en-US');
  const rateName = cfg.rate.name; // 'upheld rate'
  const minReached = cfg.minReached || 25;

  function analyze(text, opts) {
    opts = opts || {};
    const t = String(text || '').replace(/^﻿/, '');
    if (!t.trim()) return { error: 'The file is empty.' };
    if (t.slice(0, 4) === 'PK\u0003\u0004') return { error: 'This is an Excel file. Open it and save as CSV, then upload the CSV.' };
    if (t.startsWith('%PDF')) return { error: 'This is a PDF. Upload the export as CSV, TSV or pipe-delimited text.' };
    if (/\u0000/.test(t.slice(0, 2000))) return { error: 'This looks like a binary file, not text. Upload a CSV, TSV or pipe-delimited export.' };
    const raw = t.split(/\r?\n/); const delim = detectDelim(raw.filter(l => l.trim()));
    const recs = records(t, delim); if (recs.length < 2) return { error: 'The file needs a header row and at least one ' + U[0] + '.' };
    const header = recs[0].f; const col = {};
    header.forEach((h, i) => { const k = MAP[norm(h)]; if (k && !(k in col)) col[k] = i; });
    const missing = ['ts', 'outcome'].filter(k => !(k in col));
    if (missing.length) return { error: 'Missing ' + missing.map(k => cfg.need[k]).join(' and ') + '. Columns seen: ' + header.map(h => h.trim()).filter(Boolean).join(', ') + '.' };
    const get = (r, k) => (k in col && r.f[col[k]] !== undefined ? String(r.f[col[k]]).trim() : '');
    const calls = []; let noDate = 0;
    for (const r of recs.slice(1)) {
      const ms = when(get(r, 'ts')); if (ms === null) { noDate++; continue; }
      calls.push({ id: get(r, 'call_id') || 'line ' + r.line, line: r.line, ms, day: startOfDay(ms), customer: get(r, 'customer') || cfg.all.customer, workflow: get(r, 'workflow') || cfg.all.workflow, payer: get(r, 'payer') || '', unit: get(r, 'unit'), outcome: outcomeOf(get(r, 'outcome')), rawOutcome: get(r, 'outcome'), reason: get(r, 'reason'), secs: parseFloat(get(r, 'duration')) || 0, amt: parseFloat(String(get(r, 'amount')).replace(/[$,\s]/g, '')) || 0 });
    }
    if (!calls.length) return { error: 'No ' + U[1] + ' had a readable date. Dates can look like 2026-12-08, 2026-12-08 14:30 or 12/08/2026.' };
    const maxDay = Math.max.apply(null, calls.map(c => c.day)); const asOf = opts.asOf ? startOfDay(when(opts.asOf)) : maxDay;
    const recentFrom = asOf - 6 * DAY, baseFrom = recentFrom - 21 * DAY, minDay = Math.min.apply(null, calls.map(c => c.day));
    const win = c => (c.day >= recentFrom && c.day <= asOf ? 'recent' : c.day >= baseFrom && c.day < recentFrom ? 'base' : null);
    const hasBaseline = minDay < recentFrom, hasAmount = 'amount' in col;
    const seg = (key) => { const m = new Map(); calls.forEach(c => { const w = win(c); const k = key(c); let o = m.get(k); if (!o) { o = { all: blank(), recent: blank(), base: blank() }; m.set(k, o); } tally(o.all, c); if (w) tally(o[w], c); }); return m; };
    const cellMap = seg(c => c.customer + '\u0001' + c.workflow), payerMap = seg(c => c.customer + '\u0001' + c.workflow + '\u0001' + c.payer);
    const cells = [...cellMap.entries()].map(([k, o]) => { const [customer, workflow] = k.split('\u0001'); return { customer, workflow, calls: o.all.calls, rate: rate(o.all), recent: o.recent, base: o.base, rateRecent: rate(o.recent), rateBase: rate(o.base), all: o.all }; });
    const payers = [...payerMap.entries()].map(([k, o]) => { const [customer, workflow, payer] = k.split('\u0001'); return { customer, workflow, payer, recent: o.recent, base: o.base, rateRecent: rate(o.recent), rateBase: rate(o.base), all: o.all }; }).filter(p => p.payer);
    const reasonShare = (cs, w) => { const m = {}; let n = 0; cs.forEach(c => { if (win(c) !== w || !(c.outcome === 'failed' || c.outcome === 'handoff')) return; const r = c.reason || '(no reason given)'; m[r] = (m[r] || 0) + 1; n++; }); return { m, n }; };
    const issues = [], wins = [];
    const test = (rows, level) => rows.forEach(p => {
      const nB = reached(p.base), nR = reached(p.recent); if (nB < minReached || nR < minReached || p.rateBase === null || p.rateRecent === null) return;
      const z = zDrop(p.rateBase, nB, p.rateRecent, nR), delta = p.rateRecent - p.rateBase;
      const inSeg = c => c.customer === p.customer && c.workflow === p.workflow && (level === 'payer' ? c.payer === p.payer : true);
      const segCalls = calls.filter(inSeg); const a = reasonShare(segCalls, 'base'), b = reasonShare(segCalls, 'recent');
      let top = null; Object.keys(b.m).forEach(r => { const grew = b.m[r] / (b.n || 1) - (a.m[r] || 0) / (a.n || 1); if (!top || grew > top.grew) top = { reason: r, grew, recentShare: b.m[r] / (b.n || 1), baseShare: (a.m[r] || 0) / (a.n || 1), count: b.m[r] }; });
      const item = { level, customer: p.customer, workflow: p.workflow, payer: p.payer || '', rateBase: p.rateBase, rateRecent: p.rateRecent, delta, z, nBase: nB, nRecent: nR, reason: top && top.grew > 0.1 ? top : null };
      if (delta <= -0.10 && z >= 2.5) issues.push(Object.assign(item, { suggestion: playbook(item.reason ? item.reason.reason : '') }));
      else if (delta >= 0.10 && z <= -2.5) wins.push(item);
    });
    if (hasBaseline) { test(payers, 'payer'); test(cells.map(c => ({ customer: c.customer, workflow: c.workflow, payer: '', base: c.base, recent: c.recent, rateBase: c.rateBase, rateRecent: c.rateRecent })), 'workflow'); }
    const payerKeys = new Set(issues.filter(i => i.level === 'payer').map(i => i.customer + '|' + i.workflow));
    const cleaned = issues.filter(i => i.level === 'payer' || !payerKeys.has(i.customer + '|' + i.workflow));
    const winKeys = new Set(wins.filter(i => i.level === 'payer').map(i => i.customer + '|' + i.workflow));
    const winsClean = wins.filter(i => i.level === 'payer' || !winKeys.has(i.customer + '|' + i.workflow));
    const segOf = i => (i.level === 'payer' ? payers.find(x => x.customer === i.customer && x.workflow === i.workflow && x.payer === i.payer) : cells.find(x => x.customer === i.customer && x.workflow === i.workflow));
    cleaned.forEach(i => { const p = segOf(i); i.callsLost = p ? Math.round((i.rateBase - i.rateRecent) * reached(p.recent)) : 0; if (hasAmount && p) { const f = p.recent.failed || 0; i.amountLost = f ? Math.round(i.callsLost * (p.recent.failAmt / f)) : 0; } });
    cleaned.sort((a, b) => (hasAmount ? (b.amountLost || 0) - (a.amountLost || 0) : 0) || b.callsLost - a.callsLost);
    const tot = { all: blank(), recent: blank(), base: blank() }; calls.forEach(c => { tally(tot.all, c); const w = win(c); if (w) tally(tot[w], c); });
    const byDay = {}; calls.forEach(c => { const o = byDay[c.day] = byDay[c.day] || blank(); tally(o, c); });
    const days = Object.keys(byDay).map(Number).sort((a, b) => a - b).map(d => ({ day: dayStr(d), calls: byDay[d].calls, rate: rate(byDay[d]) }));
    const labels = {}; calls.forEach(c => { const k = (c.rawOutcome || '(blank)') + '\u0001' + c.outcome; labels[k] = (labels[k] || 0) + 1; });
    const outcomeLabels = Object.keys(labels).map(k => { const [raw, as] = k.split('\u0001'); return { raw, as, calls: labels[k] }; }).sort((a, b) => b.calls - a.calls);
    const customers = [...new Set(calls.map(c => c.customer))].sort(); const workflows = [...new Set(calls.map(c => c.workflow))].sort();
    const R = { delim, asOf: dayStr(asOf), asOfMs: asOf, recentFrom: dayStr(recentFrom), baseFrom: dayStr(baseFrom), hasBaseline, hasAmount, calls, cells, payers, issues: cleaned, wins: winsClean, totals: tot, rate: rate(tot.all), rateRecent: rate(tot.recent), rateBase: rate(tot.base), days, customers, workflows, skipped: noDate, columns: Object.keys(col), outcomeLabels, rows: calls.length, agentMinutes: Math.round(tot.recent.doneSecs / 60) };
    R.extras = cfg.extras ? cfg.extras(R, { DAY, dayStr, pct, money, reached }) : [];
    return R;
  }

  function drill(R, q) {
    let cs = R.calls.filter(c => c.customer === q.customer && c.workflow === q.workflow && (!q.payer || c.payer === q.payer));
    if (!cs.length) return null;
    const weeks = {}; const end = Date.parse(R.asOf + 'T00:00:00Z');
    cs.forEach(c => { const wk = Math.floor((end - c.day) / (7 * DAY)); const o = weeks[wk] = weeks[wk] || blank(); tally(o, c); });
    const trend = Object.keys(weeks).map(Number).sort((a, b) => b - a).map(w => ({ weekEnding: dayStr(end - w * 7 * DAY), calls: weeks[w].calls, rate: rate(weeks[w]) }));
    const reasons = {}; cs.forEach(c => { if (c.outcome === 'failed' || c.outcome === 'handoff') { const r = OUTCOME_LABEL[c.outcome] + ': ' + (c.reason || 'no reason given'); const o = reasons[r] = reasons[r] || { reason: r, total: 0, recent: 0 }; o.total++; if (c.day >= Date.parse(R.recentFrom + 'T00:00:00Z')) o.recent++; } });
    const sum = blank(); cs.forEach(c => tally(sum, c));
    const ps = R.payers.filter(p => p.customer === q.customer && p.workflow === q.workflow).map(p => ({ payer: p.payer, calls: p.all.calls, rate: rate(p.all), rateRecent: p.rateRecent, rateBase: p.rateBase, nRecent: reached(p.recent) })).sort((a, b) => (a.rateRecent == null ? 2 : a.rateRecent) - (b.rateRecent == null ? 2 : b.rateRecent));
    return { customer: q.customer, workflow: q.workflow, payer: q.payer || '', calls: sum.calls, rate: rate(sum), trend, reasons: Object.values(reasons).sort((a, b) => b.recent - a.recent || b.total - a.total).slice(0, 8), payers: q.payer ? [] : ps };
  }
  function issueTitle(i) { return i.customer + ', ' + low(i.workflow) + (i.payer ? ', ' + i.payer : '') + ': ' + rateName + (i.delta < 0 ? ' fell' : ' rose') + ' from ' + pct(i.rateBase) + ' to ' + pct(i.rateRecent); }

  function customerNote(R, name) {
    const cs = R.cells.filter(c => c.customer === name); if (!cs.length) return '';
    const sum = k => { const o = blank(); cs.forEach(c => ['completed', 'handoff', 'failed', 'noanswer', 'other', 'calls', 'amt', 'failAmt'].forEach(f => (o[f] += c[k][f]))); return o; };
    const rec = sum('recent'), base = sum('base');
    const iss = R.issues.filter(i => i.customer === name); const w = R.wins.filter(i => i.customer === name);
    let m = 'Hi ' + name + ' team,\n\nHere is your ' + cfg.noteTitle + ' for the week ending ' + R.asOf + '.\n\n';
    m += cfg.cap(U[1]) + ' this week: ' + rec.calls + '. ' + cfg.cap(rateName) + ': ' + pct(rate(rec)) + (R.hasBaseline && rate(base) != null ? ' (the prior three weeks averaged ' + pct(rate(base)) + ')' : '') + '.\n';
    cs.slice().sort((a, b) => b.recent.calls - a.recent.calls).forEach(c => { if (c.recent.calls) m += '- ' + c.workflow + ': ' + c.recent.calls + ' ' + U[1] + ', ' + pct(c.rateRecent) + ' ' + cfg.rate.verb + '\n'; });
    if (iss.length) { m += '\nWhat we are working on:\n'; iss.forEach((i, n) => { m += (n + 1) + '. ' + (i.payer ? i.payer + ' ' : '') + low(i.workflow) + ': ' + rateName + ' dropped from ' + pct(i.rateBase) + ' to ' + pct(i.rateRecent) + (i.reason ? ', mostly "' + i.reason.reason + '"' : '') + '. Next step: ' + i.suggestion + '\n'; }); }
    if (w.length) { m += '\nImproved:\n'; w.forEach(i => (m += '- ' + (i.payer ? i.payer + ' ' : '') + low(i.workflow) + ': ' + pct(i.rateBase) + ' to ' + pct(i.rateRecent) + '\n')); }
    const ex = (R.extras || []).filter(e => e.customer === name); if (ex.length) { m += '\nAlso on our list:\n'; ex.forEach(e => (m += '- ' + e.head + (e.sub ? ' (' + e.sub + ')' : '') + '\n')); }
    if (!iss.length && !w.length && !ex.length) m += '\nNothing unusual this week.\n';
    return m + '\nLet us know if you would like to review any of this on a call.\n\nThank you';
  }
  return { analyze, drill, customerNote, issueTitle, playbook, pct, money, low, OUTCOME_LABEL, reached, rate, cfg };
}
module.exports = { make };
