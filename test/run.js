'use strict';
// Engine tests. Each tool supplies test/story.js describing its own planted stories; everything else here is shared.
const fs = require('fs'), assert = require('assert');
const { E } = require('../lib/domain'); const S = require('./story');
const CSV = fs.readFileSync(__dirname + '/../samples/' + S.sample, 'utf8');
let n = 0; const t = (name, f) => { f(); n++; console.log('ok  ' + name); };
const R = E.analyze(CSV);
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const M = S.mini; // { head, row(day, customer, workflow, sub, word, reason) , ok, bad, wait }
const make = rows => M.head + '\n' + rows.join('\n');
const day = d => new Date(Date.UTC(2026, 10, 10 + d)).toISOString().slice(0, 10);
function stable(days, perDay, p) { const out = []; for (let d = 0; d < days; d++) for (let i = 0; i < perDay; i++) out.push(M.row(day(d), 'A', 'W', i % 2 ? 'P1' : 'P2', rnd() < p ? M.ok : M.bad, 'x')); return out; }

t('reads the sample: ' + S.rows + ' rows, as-of ' + S.asOf + ', untidy rows skipped', () => { assert.equal(R.rows, S.rows); assert.equal(R.skipped, S.skipped); assert.equal(R.asOf, S.asOf); });
t('finds the planted drops, biggest first, and names the reason that grew', () => {
  assert.equal(R.issues.length, S.issues.length, 'issues: ' + R.issues.map(E.issueTitle).join(' | '));
  S.issues.forEach((w, i) => { const x = R.issues[i]; assert.equal(x.customer, w.customer); assert.equal(x.workflow, w.workflow); assert.equal(x.payer, w.payer); assert.match(x.reason.reason, w.reason); assert.match(x.suggestion, w.suggestion); assert(x.rateBase - x.rateRecent >= 0.1); });
  for (let i = 1; i < R.issues.length; i++) assert(R.issues[i - 1].callsLost >= R.issues[i].callsLost || R.hasAmount);
});
t('finds the improvement and ignores the decoy', () => {
  assert.equal(R.wins.length, 1); assert.equal(R.wins[0].customer, S.win.customer); assert.equal(R.wins[0].payer, S.win.payer);
  assert(!R.issues.concat(R.wins).some(i => i.customer === S.decoy.customer && i.workflow === S.decoy.workflow && i.payer === S.decoy.payer));
});
t('a sub-segment problem is not listed twice as a stage-level problem', () => R.issues.forEach(i => { if (i.level === 'workflow') assert(!R.issues.some(j => j.level === 'payer' && j.customer === i.customer && j.workflow === i.workflow)); }));
t('the extra check finds what it should', () => { assert.equal(R.extras.length, S.extras.length, R.extras.map(e => e.head).join(' | ')); S.extras.forEach((re, i) => assert.match(R.extras[i].head, re)); });
t('outcome words are read the way the labels say', () => {
  const rows = Object.keys(S.words).map(w => M.row('2026-12-01', 'A', 'W', 'P', w, '')); const x = E.analyze(make(rows)); const m = {}; x.outcomeLabels.forEach(o => (m[o.raw] = o.as)); assert.deepEqual(m, S.words);
});
t('the rate leaves undecided rows out of the denominator', () => { const x = E.analyze(make([M.row('2026-12-01', 'A', 'W', 'P', M.ok, ''), M.row('2026-12-01', 'A', 'W', 'P', M.bad, ''), M.row('2026-12-01', 'A', 'W', 'P', M.wait, ''), M.row('2026-12-01', 'A', 'W', 'P', M.wait, '')])); assert.equal(x.rate, 0.5); assert.equal(x.totals.all.calls, 4); });
t('date formats: ISO, ISO with time, US with time', () => { const x = E.analyze(make([M.row('2026-12-01', 'A', 'W', 'P', M.ok, ''), M.row('2026-12-02 14:30', 'A', 'W', 'P', M.ok, ''), M.row('12/03/2026 9:05', 'A', 'W', 'P', M.ok, '')])); assert.equal(x.rows, 3); assert.equal(x.asOf, '2026-12-03'); });
t('plain errors for empty, Excel, PDF, binary, missing columns, no dates', () => {
  assert.match(E.analyze('').error, /empty/); assert.match(E.analyze('PK\u0003\u0004abc').error, /Excel/); assert.match(E.analyze('%PDF-1.4 x').error, /PDF/); assert.match(E.analyze('a\u0000b\nc').error, /binary/);
  const m = E.analyze('thing,color\n1,red'); assert.match(m.error, /^Missing /); assert.match(m.error, /thing, color/);
  assert.match(E.analyze(M.head + '\n' + M.row('nope', 'A', 'W', 'P', M.ok, '')).error, /readable date/);
});
t('other delimiters work, and quoted fields can hold commas and line breaks', () => {
  const sw = d => CSV.split('\n').slice(0, 400).map(l => l.split(',').join(d)).join('\n');
  const base = E.analyze(CSV.split('\n').slice(0, 400).join('\n')).rows;
  assert.equal(E.analyze(sw('|')).delim, '|'); assert.equal(E.analyze(sw('\t')).delim, '\t'); assert.equal(E.analyze(sw(';')).delim, ';');
  assert(Math.abs(E.analyze(sw('|')).rows - base) <= 3, 'pipe rows ' + E.analyze(sw('|')).rows + ' vs ' + base);
  const q = E.analyze(make([M.row('2026-12-01', '"Smith, Jones & Co"', 'W', 'P', M.bad, '"line one\nline two"'), M.row('2026-12-01', 'B', 'W', 'P', M.ok, '')])); assert.equal(q.rows, 2); assert(q.customers.includes('Smith, Jones & Co'));
});
t('a short export has no baseline, so nothing is flagged', () => { const x = E.analyze(make(stable(5, 30, 0.8))); assert.equal(x.hasBaseline, false); assert.equal(x.issues.length, 0); });
t('stable data does not raise false alarms (30 seeded runs)', () => { let alarms = 0; for (let k = 0; k < 30; k++) { seed = 100 + k; const x = E.analyze(make(stable(28, 40, 0.8))); alarms += x.issues.length + x.wins.length; } assert(alarms <= 1, 'alarms: ' + alarms); });
t('a real drop in otherwise steady data is caught', () => { seed = 3; const rows = stable(21, 40, 0.85).concat(stable(28, 40, 0.5).slice(21 * 40)); const x = E.analyze(make(rows)); assert(x.issues.length >= 1); assert(x.issues[0].rateBase - x.issues[0].rateRecent > 0.25); });
t('a segment with too few rows is never flagged', () => { const rows = []; for (let d = 0; d < 28; d++) rows.push(M.row(day(d), 'A', 'W', 'P', d < 21 ? M.ok : M.bad, 'x')); assert.equal(E.analyze(make(rows)).issues.length, 0); });
t('drill: weekly trend, reasons and sub-segments for one segment', () => { const i = R.issues[0]; const d = E.drill(R, { customer: i.customer, workflow: i.workflow }); assert.equal(d.trend.length, 4); assert(d.trend[3].rate < d.trend[0].rate); assert(d.reasons.some(r => S.issues[0].reason.test(r.reason))); assert.equal(d.payers[0].payer, i.payer); assert.equal(E.drill(R, { customer: 'Nobody', workflow: 'x' }), null); });
t('customer note: real numbers, the right customer only', () => { const N = S.note; const note = E.customerNote(R, N.customer); N.has.forEach(re => assert.match(note, re)); N.hasNot.forEach(re => assert(!re.test(note), 'should not match ' + re)); });
t('the playbook falls back to a plain, honest step when the reason is unknown', () => assert.match(E.playbook('something odd'), /pattern|write down|transcript/i));
console.log(n + ' engine tests passed');
