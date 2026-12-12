'use strict';
// The agent reads the resident message, checks open requests, history and the vendor roster with tools, then submits a triage.
// The model only chooses trade, urgency, vendor and the questions to ask. The server validates each choice, never lets a model
// lower an emergency, and writes the dispatch text and the resident reply itself from the fields.
const { makeClient } = require('./llm'); const D = require('./domain');

const TOOLS = [
  { name: 'get_open_requests', description: 'Open maintenance requests for a unit, to check for a duplicate.', input_schema: { type: 'object', properties: { unit: { type: 'string' } }, required: ['unit'] } },
  { name: 'get_history', description: 'Completed requests for a unit in the last 90 days, to spot repeat problems.', input_schema: { type: 'object', properties: { unit: { type: 'string' } }, required: ['unit'] } },
  { name: 'list_vendors', description: 'Vendors on the roster for a trade, with whether they take emergencies, typical response in hours and on-time percent.', input_schema: { type: 'object', properties: { trade: { type: 'string', enum: D.TRADES } }, required: ['trade'] } },
  { name: 'submit_triage', description: 'Submit the final triage once. Trade and urgency must be from the allowed lists. vendor_id must come from list_vendors. Give up to three short questions only if something needed is missing. "why" is one plain sentence. If a question was asked, put the answer in "answer".', input_schema: { type: 'object', properties: { trade: { type: 'string', enum: D.TRADES }, urgency: { type: 'string', enum: D.URGENCY }, vendor_id: { type: 'string' }, questions: { type: 'array', items: { type: 'string' } }, why: { type: 'string' }, answer: { type: 'string' } }, required: ['trade', 'urgency', 'why'] } },
];
const SYSTEM = `You are the first-line triage for a property management maintenance desk. A resident sent a message. A rule-based first pass is already done, and you check it.

Rules:
- Use the tools: check open requests and history for the unit, and the vendors for the trade, before you decide.
- Choose the trade and urgency. Emergency means danger to people or property right now: gas, fire, flooding, sewage, an unsecured unit, no heat in freezing weather. Urgent means same day: no cooling in heat, no hot water, no fridge, locked out. Routine is everything else.
- Never lower an emergency. Do not invent vendors, units or facts that are not in the message or the tools.
- If a message is not maintenance, choose trade "none".
- Plain language, no exclamation marks. Finish by calling submit_triage once.`;

function runTool(name, input, ctx) {
  input = input || {}; const d = ctx.data, u = String(input.unit || '').toUpperCase();
  if (name === 'get_open_requests') return { open: (d.open || []).filter(o => o.unit === u) };
  if (name === 'get_history') return { completed_last_90_days: (d.history || []).filter(h => h.unit === u) };
  if (name === 'list_vendors') return { vendors: (d.vendors || []).filter(v => v.trades.includes(input.trade)).map(v => ({ vendor_id: v.id, name: v.name, takes_emergencies: v.emergency, typical_response_hours: v.resp, on_time_percent: v.ontime })) };
  return { error: 'Unknown tool.' };
}
const describe = (n, i, o) => n === 'get_open_requests' ? 'Checked open requests for ' + (i.unit || '?') + ': ' + (o.open || []).length + ' found' : n === 'get_history' ? 'Read the last 90 days for ' + (i.unit || '?') + ': ' + (o.completed_last_90_days || []).length + ' visits' : n === 'list_vendors' ? 'Looked up ' + (i.trade || '?') + ' vendors: ' + (o.vendors || []).length : n;

function build(ctx, sub, source) {
  sub = sub || {}; const rules = ctx.rules; const r = D.triage(ctx.message, ctx.data);
  const trade = D.TRADES.includes(sub.trade) ? sub.trade : r.trade;
  let urgency = D.URGENCY.includes(sub.urgency) ? sub.urgency : r.urgency;
  const rank = u => D.URGENCY.indexOf(u); // lower index is more urgent
  if (rules.urgency === 'Emergency' || rules.flags.length) { if (rank(urgency) > rank(rules.urgency)) urgency = rules.urgency; }
  r.trade = rules.safetyKind === 'gas' ? 'none' : trade; r.urgency = urgency;
  r.vendors = D.pickVendors(ctx.data.vendors, r.trade, r.urgency);
  if (!r.vendors.length && r.trade !== 'none' && r.trade !== rules.trade) { r.trade = rules.trade; r.vendors = D.pickVendors(ctx.data.vendors, r.trade, r.urgency); } // a model cannot trade away the only capable vendor
  r.vendor = r.vendors.find(v => v.id === sub.vendor_id) || r.vendors[0] || null;
  if (Array.isArray(sub.questions) && sub.questions.length) r.questions = sub.questions.map(q => String(q).replace(/\s+/g, ' ').trim()).filter(q => q && q.length <= 140).slice(0, 3);
  if (r.trade === 'none') r.questions = [];
  return { source, triage: D.finalize(r, String(sub.why || '').slice(0, 220)), answer: String(sub.answer || '').slice(0, 500) };
}
function basePlan(ctx) { return { source: 'rules', triage: ctx.rules, answer: '' }; }

async function runAgent(o) {
  const ctx = o.ctx, client = o.client || makeClient(o.llm, { fetchImpl: o.fetchImpl, sleep: o.sleep }), maxTurns = o.maxTurns || 8;
  const first = 'Resident message:\n"""' + ctx.message + '"""\n\nRule-based first pass: ' + D.ruleSummary(ctx.rules) + (ctx.rules.flags.length ? ' (flags: ' + ctx.rules.flags.join(', ') + ')' : '') + '.\n\n' + (o.question ? 'Question from the dispatcher: ' + String(o.question).slice(0, 400) + '\n\n' : '') + 'Check it with the tools, then submit your triage.';
  client.start(SYSTEM, TOOLS, first);
  const trace = [], usage = { input: 0, output: 0 }; let sub = null;
  for (let t = 0; t < maxTurns && !sub; t++) {
    const r = await client.step(); usage.input += r.usage.input; usage.output += r.usage.output;
    if (!r.calls.length) { client.nudge('Call submit_triage now.'); continue; }
    const results = [];
    for (const c of r.calls) {
      if (c.name === 'submit_triage') { sub = c.input || {}; trace.push({ tool: 'submit_triage', note: 'Triage submitted' }); results.push({ id: c.id, content: 'Received.' }); continue; }
      const out = runTool(c.name, c.input, ctx); trace.push({ tool: c.name, input: c.input || {}, note: describe(c.name, c.input || {}, out) });
      results.push({ id: c.id, content: JSON.stringify(out).slice(0, 4000) });
    }
    client.addResults(results);
  }
  if (!sub) { const b = basePlan(ctx); b.note = 'The agent did not finish, so this is the rule-based triage.'; return { plan: b, trace, usage }; }
  return { plan: build(ctx, sub, 'agent'), trace, usage, model: client.label };
}
module.exports = { TOOLS, SYSTEM, runTool, basePlan, build, runAgent };
