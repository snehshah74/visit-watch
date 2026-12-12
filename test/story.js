'use strict';
module.exports = {
  sample: 'sample-work-orders.csv', rows: 3527, skipped: 2, asOf: '2026-12-08', idRe: /^WO\d+$/,
  issues: [
    { customer: 'Lakeview Rentals', workflow: 'HVAC', payer: 'Oakmoor HVAC', reason: /Parts not on the truck/, suggestion: /parts/i },
    { customer: 'Cedar Row Property Group', workflow: 'Plumbing', payer: 'Fernhill Plumbing', reason: /Vendor no-show/, suggestion: /backup vendor/i },
  ],
  win: { customer: 'Northbank Management', payer: 'Tidewater Appliance' },
  decoy: { customer: 'Northbank Management', workflow: 'Electrical', payer: 'Marlow Electric' },
  extras: [/Roofing: \d+ of \d+ older work orders are still open/],
  words: { 'Fixed on first visit': 'completed', 'Revisit needed': 'handoff', 'Return visit scheduled': 'handoff', 'Vendor no-show': 'failed', Reopened: 'failed', Open: 'noanswer', 'Awaiting vendor': 'noanswer', Banana: 'other' },
  mini: { head: 'work_order_id,created_date,property_manager,category,vendor,outcome,reason,invoice_amount', row: (d, c, w, p, word, reason) => ['WO1', d, c, w, p, word, reason, '100.00'].join(','), ok: 'Fixed on first visit', bad: 'Vendor no-show', wait: 'Open' },
  note: { customer: 'Lakeview Rentals', has: [/HVAC/, /Parts not on the truck/, /first-visit fix rate dropped/], hasNot: [/Cedar Row|Northbank/] },
  headline: /first-visit fix rate fell/, fakeHeadline: 'Two vendors are missing visits. Start with Fernhill Plumbing for Cedar Row.', fakeAnswer: 'No. Only Cedar Row Property Group is affected by the no-show problem.',
};
