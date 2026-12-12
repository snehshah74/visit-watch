'use strict';
// Builds samples/sample-work-orders.csv: a made-up export of maintenance work orders and how each visit went, for three invented property managers.
// Everything is synthetic. Planted stories, so you can check the tool finds them:
//   1. Cedar Row Property Group, plumbing, Fernhill Plumbing: first-visit fix rate collapses from Dec 1 (vendor no-shows)
//   2. Lakeview Rentals, HVAC, Oakmoor HVAC: drops from Nov 29 (parts not on the truck)
//   3. Northbank Management, appliances, Tidewater Appliance: improves from Dec 2 (a triage fix for the wrong trade)
//   Decoy: Northbank electrical, Marlow Electric has too few work orders to trust.
//   Extra: many Cedar Row roofing work orders from November are still open.
const CFG = {
  file: 'sample-work-orders.csv', seed: 20261503, idStart: 7300200, weekend: 0.35, handShare: 0.25, pend: [0.34, 0.14, 0.04],
  cols: ['work_order_id', 'created_date', 'property_manager', 'category', 'vendor', 'outcome', 'reason', 'invoice_amount'],
  segs: [
    ['Cedar Row Property Group', 'Plumbing', 20, { 'Fernhill Plumbing': 5, 'Clearpath Plumbing': 3 }, 0.85, [90, 480]],
    ['Cedar Row Property Group', 'HVAC', 14, { 'Oakmoor HVAC': 4, 'Fernhill Plumbing': 1 }, 0.8, [140, 900]],
    ['Cedar Row Property Group', 'Roofing', 12, { 'Ridgeback Roofing': 4 }, 0.8, [300, 2400]],
    ['Lakeview Rentals', 'HVAC', 22, { 'Oakmoor HVAC': 5, 'Clearpath Plumbing': 2, 'Fernhill Plumbing': 2 }, 0.82, [140, 900]],
    ['Lakeview Rentals', 'Appliance', 14, { 'Tidewater Appliance': 4, 'Marlow Electric': 2 }, 0.8, [80, 420]],
    ['Lakeview Rentals', 'Plumbing', 16, { 'Clearpath Plumbing': 4, 'Fernhill Plumbing': 2 }, 0.86, [90, 480]],
    ['Northbank Management', 'Appliance', 18, { 'Tidewater Appliance': 5, 'Marlow Electric': 3 }, 0.82, [80, 420]],
    ['Northbank Management', 'Electrical', 26, { 'Marlow Electric': 1, 'Kestrel Electric': 20 }, 0.84, [80, 360]],
    ['Northbank Management', 'Plumbing', 12, { 'Clearpath Plumbing': 4, 'Fernhill Plumbing': 3 }, 0.85, [90, 480]],
  ],
  rules: [
    { c: 'Cedar Row Property Group', w: 'Plumbing', s: 'Fernhill Plumbing', from: '2026-12-01', p: 0.5, bias: ['failed', 'Vendor no-show', 0.7] },
    { c: 'Lakeview Rentals', w: 'HVAC', s: 'Oakmoor HVAC', from: '2026-11-29', p: 0.5, bias: ['handoff', 'Parts not on the truck', 0.66] },
    { c: 'Northbank Management', w: 'Appliance', s: 'Tidewater Appliance', to: '2026-12-01', p: 0.64, bias: ['failed', 'Wrong trade dispatched', 0.6] },
    { c: 'Northbank Management', w: 'Appliance', s: 'Tidewater Appliance', from: '2026-12-02', p: 0.93 },
  ],
  pendRules: [{ c: 'Cedar Row Property Group', w: 'Roofing', minD: 11, p: 0.4 }],
  reasons: ['Vendor no-show', 'Parts not on the truck', 'Resident not home', 'Wrong trade dispatched', 'Needed owner approval', 'Issue not as described'],
  out: { completed: ['Fixed on first visit', 'Fixed on first visit', 'Resolved first visit'], handoff: ['Revisit needed', 'Return visit scheduled'], failed: ['Vendor no-show', 'Escalated to manager', 'Reopened'], noanswer: ['Open', 'Scheduled', 'Awaiting vendor'] },
  row: (o, c) => ['WO' + c.next(), o.dstr, o.client, o.wf, o.sub, o.outWord, o.reason, (Math.round((o.extra[0] + c.rnd() * (o.extra[1] - o.extra[0])) * 100) / 100).toFixed(2)],
  tail: (rows, c) => {
    for (let i = 0; i < 9; i++) rows.push(['WO' + c.next(), new Date(c.END - i * c.DAY).toISOString().slice(0, 10), 'Northbank Management', 'Electrical', 'Marlow Electric', i < 7 ? 'Reopened' : 'Fixed on first visit', 'Vendor no-show', '120.00']);
    rows.push(['WO' + c.next(), '', 'Cedar Row Property Group', 'Plumbing', 'Fernhill Plumbing', 'Fixed on first visit', '', '150.00']);
    rows.push(['WO' + c.next(), 'not a date', 'Cedar Row Property Group', 'Plumbing', 'Fernhill Plumbing', 'Reopened', 'Vendor no-show', '$1,200.00']);
  },
};
const fs = require('fs'), path = require('path');
let seed = CFG.seed; const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)]; const wpick = o => { let r = rnd() * Object.values(o).reduce((a, b) => a + b, 0); for (const k in o) { if ((r -= o[k]) < 0) return k; } return Object.keys(o)[0]; };
const END = Date.UTC(2026, 11, 8), DAY = 864e5;
const rows = [CFG.cols]; let n = CFG.idStart;
const ctx = { rnd, pick, wpick, END, DAY, next: () => n++ };
for (let d = 27; d >= 0; d--) {
  const day = END - d * DAY, dstr = new Date(day).toISOString().slice(0, 10), dow = new Date(day).getUTCDay();
  for (const seg of CFG.segs) {
    const [client, wf, perDay, sw, baseRate, extra] = seg;
    if (CFG.skipDay && CFG.skipDay(dow, client, dstr)) continue;
    const count = Math.round(perDay * (0.92 + rnd() * 0.16) * ([0, 6].includes(dow) ? CFG.weekend : 1));
    for (let i = 0; i < count; i++) {
      const sub = wpick(sw);
      if ((CFG.stop || []).some(s => s.c === client && s.s === sub && dstr > s.after)) continue;
      let p = baseRate + (rnd() - 0.5) * 0.03, bias = null;
      for (const r of CFG.rules) if (r.c === client && r.w === wf && (!r.s || r.s === sub) && (!r.from || dstr >= r.from) && (!r.to || dstr <= r.to)) { p = r.p; if (r.bias) bias = r.bias; }
      let pending = d <= 2 ? CFG.pend[0] : d <= 6 ? CFG.pend[1] : CFG.pend[2];
      for (const r of CFG.pendRules || []) if (r.c === client && r.w === wf && (!r.s || r.s === sub) && d >= r.minD) pending = r.p;
      let outcome, reason = '';
      if (rnd() < pending) outcome = 'noanswer';
      else if (rnd() < p) outcome = 'completed';
      else { outcome = rnd() < CFG.handShare ? 'handoff' : 'failed'; if (bias && rnd() < bias[2]) { outcome = bias[0]; reason = bias[1]; } else reason = pick(CFG.reasons); }
      if (outcome === 'completed' || outcome === 'noanswer') reason = '';
      rows.push(CFG.row({ dstr, client, wf, sub, outcome, outWord: pick(CFG.out[outcome]), reason, extra }, ctx));
    }
  }
}
(CFG.tail || (() => {}))(rows, ctx);
const esc = v => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
fs.writeFileSync(path.join(__dirname, CFG.file), rows.map(r => r.map(esc).join(',')).join('\n') + '\n');
console.log('wrote ' + CFG.file + ' with ' + (rows.length - 1) + ' rows');
