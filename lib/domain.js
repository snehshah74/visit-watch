'use strict';
// Everything specific to this tool lives here: the words, the outcome rules, the playbook and the extra checks.
const { make } = require('./engine'); const { make: makeAgent } = require('./agentkit');
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const cfg = {
  id: 'visit-watch', product: 'Visit watch',
  unit: ['work order', 'work orders'], cap,
  dim: { customer: ['property manager', 'property managers'], workflow: ['category', 'categories'], sub: ['vendor', 'vendors'] },
  all: { customer: 'All property managers', workflow: 'All categories' },
  syn: {
    call_id: 'workorderid workorder ticketid ticket requestid jobid orderid',
    ts: 'createddate date created requestdate opened reported datetime timestamp scheduleddate',
    customer: 'propertymanager manager pm client customer portfolio account company',
    workflow: 'category trade type issuetype worktype maintenancetype problemtype',
    payer: 'vendor contractor technician provider servicepro',
    outcome: 'outcome status result disposition resolution',
    reason: 'reason cause issue note failurereason revisitreason',
    amount: 'invoiceamount amount cost invoice total price',
  },
  need: { ts: 'a date column (the date the work order was created)', outcome: 'an outcome column (fixed, revisit needed, open)' },
  outcomes: [
    ['failed', /no[- ]?show|escalat|unresolved|reopen|failed|abandon/],
    ['handoff', /revisit|return visit|second visit|follow[- ]?up|partial/],
    ['noanswer', /open|scheduled|pending|awaiting|in progress|dispatched|waiting/],
    ['completed', /fixed|resolved|complete|closed|done/],
  ],
  labels: { completed: 'Fixed first visit', handoff: 'Revisit needed', failed: 'Failed or escalated', noanswer: 'Open', other: 'Other' },
  rate: { name: 'first-visit fix rate', verb: 'fixed on the first visit', badVerb: 'needed a revisit or went wrong' },
  minReached: 25,
  playbook: [
    [/no[- ]?show|did not arrive|missed|late arrival|cancel/, 'Call the vendor today. If the next 48 hours are not covered, move these jobs to a backup vendor, and add a confirm-the-day-before text to this vendor\'s jobs.'],
    [/part|material|not on the truck|ordered|supply/, 'Ask the vendor to carry or pre-order the common parts for this category, and have the coordinator confirm parts before dispatching.'],
    [/resident|not home|access|no answer|reschedul|tenant/, 'Get a firm time window from the resident before dispatch, and send a reminder with the arrival window.'],
    [/wrong trade|diagnos|scope|not as described|unclear|description|triage/, 'Look at how these requests were triaged. Ask the resident for a photo and the key detail, and route to the right trade before dispatch.'],
    [/approval|owner|quote|estimate|authoriz|cap\b/, 'Check the approval limit for this property manager. A higher threshold, or a standing pre-approval for this category, would remove the wait.'],
  ],
  playbookDefault: 'Pull the jobs that needed a revisit, group them by what the vendor or resident said, and write down the pattern before changing how they are dispatched.',
  owner: r => { const s = String(r || '').toLowerCase(); if (/no[- ]?show|part|material|late|vendor/.test(s)) return 'Vendor manager'; if (/approval|owner|quote|estimate/.test(s)) return 'Property manager'; return 'Maintenance coordinator'; },
  noteTitle: 'maintenance summary', noteSubject: c => 'Weekly maintenance summary for ' + c,
  system: `You help the operations team at a company that coordinates maintenance work orders for property managers. A product manager has loaded an export of work orders and how each visit went (fixed on the first visit, revisit needed, no-show or escalated, open). Work out which category of work with which vendor for which property manager got worse this week, why, and what to do first.

Rules:
- Use the tools to check facts before you state them. Never invent property managers, categories, vendors, work order ids, rates, dollar amounts or counts.
- Say what changed (before and after first-visit fix rates, work orders affected) and the most likely cause from the reasons. If the data does not show a cause, say so. Do not guess at causes the reasons do not support.
- Rank actions by value affected, biggest first. Name an owner: the vendor manager, the maintenance coordinator or the property manager.
- Tickets and property manager notes are generated from the data, so do not write them.
- Plain language, no exclamation marks.
- Finish by calling submit_plan once. If the user asked a question, put the direct answer in "answer".`,
  // Work orders created more than 10 days before the end of the export that are still open.
  extras: (R, h) => {
    const cut = R.asOfMs - 10 * h.DAY, m = new Map();
    R.calls.forEach(c => { if (c.day > cut) return; const k = c.customer + '\u0001' + c.workflow; const o = m.get(k) || { customer: c.customer, workflow: c.workflow, n: 0, all: 0, amt: 0, oldest: c.day }; o.all++; if (c.outcome === 'noanswer') { o.n++; o.amt += c.amt; if (c.day < o.oldest) o.oldest = c.day; } m.set(k, o); });
    return [...m.values()].filter(o => o.n >= 5 && o.n / o.all >= 0.2).sort((a, b) => b.n - a.n).slice(0, 5).map(o => ({ customer: o.customer, workflow: o.workflow, big: o.n + '', head: o.workflow + ': ' + o.n + ' of ' + o.all + ' older work orders are still open', where: o.customer, sub: 'These were created more than 10 days before the end of the export. The oldest was created on ' + h.dayStr(o.oldest) + (R.hasAmount && o.amt ? ', and about ' + h.money(o.amt) + ' of invoices is waiting on them.' : '.'), next: 'Ask the coordinator what each one is waiting for, and close or reassign the ones no one owns.' }));
  },
  ui: {
    tag: 'A weekly view of maintenance visits and how they went',
    h1: 'Which vendors are missing the first visit, and why',
    lede: 'Upload an export of your maintenance work orders. You get the categories and vendors where the first-visit fix rate fell, the reason that grew, the invoice value affected, a ticket for the vendor manager and a note for each property manager, plus work orders that have been open too long.',
    sampleBtn: 'Try the sample: 3,000 work orders, 3 property managers',
    demoCap: 'Every square is one work order. This is invented data for one vendor\'s plumbing jobs over 28 days. When the vendor started missing appointments, the red squares appeared.',
    needs: [['date', 'Required. The date the work order was created: 2026-12-08 or 12/08/2026.'], ['outcome', 'Required. Fixed on first visit, revisit needed, no-show, open and similar words are understood.'], ['property manager', 'The client the work was done for.'], ['category', 'Plumbing, HVAC, appliance and so on.'], ['vendor', 'Needed to find a problem tied to one vendor.'], ['reason and invoice amount', 'Why a visit went wrong, and the invoice value. Needed to say why and how much.']],
    demoFlag: 'Vendor starts missing visits',
    tapeTitle: 'The work order tape', tapeSub: 'Each square is one work order. Pick a finding or any property manager and category to see what happened day by day. The shaded days are this week.',
    gridTitle: 'Every property manager and category', qExample: 'Optional question, for example: is Fernhill Plumbing missing visits for every property manager?',
    c_paper: '#F8F7F4', c_ink: '#1C1B22', c_done: '#2F6B5F', c_hand: '#C58A2A', c_fail: '#B8402F', c_failbg: '#FAEDE8', c_goodbg: '#E6F0EC',
    colors: { completed: '#2F6B5F', handoff: '#C58A2A', failed: '#B8402F', noanswer: '#D8D6D0', other: '#BDBAB3' }, band: '#E6F0EC',
    legend: { completed: 'Fixed first visit', handoff: 'Revisit needed', failed: 'Failed or escalated', noanswer: 'Open' },
    verb: 'fixed on the first visit', verbcap: 'Fixed on the first visit', bad: 'needing a revisit or gone wrong', u1: 'work order', u2: 'work orders', u2cap: 'Work orders',
    t1: 'Work orders this week', t2: 'Fixed first visit', t3: 'Revisit needed', custCap: 'Property manager', wfCap: 'Category', subCap: 'Vendor',
    whyHead: 'Why visits went wrong',
    method: 'The first-visit fix rate is work orders fixed on the first visit divided by work orders with a result. Open work orders are left out. A segment is flagged only when both periods have at least 25 work orders with a result, the drop is 10 points or more, and it is statistically clear. Dollar figures use the average invoice of the failed visits.',
    extrasTitle: 'Work orders open too long', extrasSub: 'Work orders created more than 10 days before the end of the export that are still open.',
    file: 'visit-watch', sample: 'sample-work-orders.csv',
  },
};
const E = make(cfg); const A = makeAgent(cfg, E);
module.exports = { cfg, E, A };
