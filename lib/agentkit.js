'use strict';
// An agent that reviews a week of exported records with read-only tools and returns a ranked plan.
// The model proposes; the server checks: unknown segments are dropped and every number is recomputed from the data.
// Without a model, basePlan() gives a rule-based plan.
function make(cfg, E) {
  const { makeClient } = require('./llm');
  const C = E, pct = E.pct, U = cfg.unit, rn = cfg.rate.name;
  const lite = x => (x == null ? null : Math.round(x * 1000) / 10);
  function ticket(R, i) {
    const t0 = Date.parse(R.recentFrom + 'T00:00:00Z');
    const ids = R.calls.filter(c => c.customer === i.customer && c.workflow === i.workflow && (!i.payer || c.payer === i.payer) && (c.outcome === 'failed' || c.outcome === 'handoff') && c.day >= t0 && (!i.reason || c.reason === i.reason.reason)).slice(0, 5).map(c => c.id);
    return {
      title: C.issueTitle(i),
      body: cfg.dim.customer[0][0].toUpperCase() + cfg.dim.customer[0].slice(1) + ': ' + i.customer + '\n' + cfg.dim.workflow[0][0].toUpperCase() + cfg.dim.workflow[0].slice(1) + ': ' + i.workflow + (i.payer ? '\n' + cfg.dim.sub[0][0].toUpperCase() + cfg.dim.sub[0].slice(1) + ': ' + i.payer : '') + '\nWindow: ' + R.recentFrom + ' to ' + R.asOf + ' compared with ' + R.baseFrom + ' to ' + R.recentFrom + '\n\n' + cfg.cap(rn) + ' fell from ' + pct(i.rateBase) + ' (' + i.nBase + ' ' + U[1] + ' decided) to ' + pct(i.rateRecent) + ' (' + i.nRecent + '). About ' + i.callsLost + ' more ' + U[1] + ' than usual ' + cfg.rate.badVerb + '.' + (i.amountLost ? ' Roughly ' + E.money(i.amountLost) + ' of flagged value is affected.' : '') + (i.reason ? '\nThe reason that grew most: "' + i.reason.reason + '" (' + i.reason.count + ' ' + U[1] + ', ' + pct(i.reason.recentShare) + ' of problem ' + U[1] + ', up from ' + pct(i.reason.baseShare) + ').' : '\nNo single reason stands out.') + (ids.length ? '\n\nExamples to review: ' + ids.join(', ') : '') + '\n\nSuggested first step: ' + i.suggestion,
      owner: cfg.owner(i.reason && i.reason.reason),
    };
  }
  const lostText = i => (i.amountLost ? 'about ' + E.money(i.amountLost) + ' affected' : 'about ' + i.callsLost + ' extra ' + U[1]);
  function headline(R) {
    if (!R.hasBaseline) return 'This export covers less than a week, so there is nothing to compare yet. Overall ' + rn + ' is ' + pct(R.rate) + '.';
    const n = R.issues.length; const ex = (R.extras || []).length;
    if (n) { const lost = R.issues.reduce((a, i) => a + i.callsLost, 0); const amt = R.issues.reduce((a, i) => a + (i.amountLost || 0), 0); return n + (n === 1 ? ' segment slipped' : ' segments slipped') + ' this week, ' + (amt ? 'about ' + E.money(amt) + ' affected' : 'about ' + lost + ' extra ' + U[1] + ' ' + cfg.rate.badVerb) + '. Biggest: ' + C.issueTitle(R.issues[0]) + '.' + (ex ? ' ' + ex + ' more ' + (ex === 1 ? 'item needs' : 'items need') + ' a look below.' : ''); }
    return 'No segment dropped significantly this week. Overall ' + rn + ' is ' + pct(R.rateRecent) + ' against ' + pct(R.rateBase) + ' before.' + (ex ? ' ' + ex + ' ' + (ex === 1 ? 'item needs' : 'items need') + ' a look below.' : '');
  }
  const notes = R => R.customers.map(c => ({ customer: c, subject: cfg.noteSubject(c), body: C.customerNote(R, c) }));
  function basePlan(R) {
    const actions = R.issues.map((i, n) => ({ priority: n + 1, title: (i.payer ? i.payer + ': ' : '') + i.workflow + ' for ' + i.customer, why: cfg.cap(rn) + ' fell from ' + pct(i.rateBase) + ' to ' + pct(i.rateRecent) + (i.reason ? '. The reason that grew most is "' + i.reason.reason + '".' : '.') + ' ' + cfg.cap(lostText(i)) + ' this week. ' + i.suggestion, owner: cfg.owner(i.reason && i.reason.reason), customer: i.customer, workflow: i.workflow, payer: i.payer, callsLost: i.callsLost, amountLost: i.amountLost || 0 }));
    return { headline: headline(R), actions, tickets: R.issues.slice(0, 6).map(i => ticket(R, i)), notes: notes(R), improved: R.wins.map(w => C.issueTitle(w)), source: 'rules' };
  }
  const TOOLS = [
    { name: 'get_summary', description: 'Overall ' + rn + ' this week against the three weeks before, counts, every ' + cfg.dim.customer[0] + ' and ' + cfg.dim.workflow[0] + ', the segments the system already flagged as dropped or improved, and other items it flagged.', input_schema: { type: 'object', properties: {} } },
    { name: 'list_segments', description: cfg.cap(rn) + ' this week and before for each ' + cfg.dim.customer[0] + ' and ' + cfg.dim.workflow[0] + ' (and ' + cfg.dim.sub[0] + ' if payers=true). Optional filters.', input_schema: { type: 'object', properties: { customer: { type: 'string' }, workflow: { type: 'string' }, payers: { type: 'boolean' }, limit: { type: 'integer' } } } },
    { name: 'drill_down', description: 'Weekly trend, failure and handoff reasons, and ' + cfg.dim.sub[0] + ' breakdown for one ' + cfg.dim.customer[0] + ' and ' + cfg.dim.workflow[0] + ', optionally one ' + cfg.dim.sub[0] + '.', input_schema: { type: 'object', properties: { customer: { type: 'string' }, workflow: { type: 'string' }, payer: { type: 'string' } }, required: ['customer', 'workflow'] } },
    { name: 'sample_records', description: 'Real ' + U[0] + ' ids with date, outcome and reason, for a segment. Use to give the team examples to look at.', input_schema: { type: 'object', properties: { customer: { type: 'string' }, workflow: { type: 'string' }, payer: { type: 'string' }, outcome: { type: 'string', enum: ['failed', 'handoff', 'completed', 'noanswer'] }, since_days: { type: 'integer', description: 'Only records in the last N days' }, limit: { type: 'integer' } }, required: ['customer', 'workflow'] } },
    { name: 'submit_plan', description: 'Finish. Call exactly once after you have verified findings with the other tools.', input_schema: { type: 'object', properties: {
      headline: { type: 'string', description: 'One or two sentences: how things are going and the most important thing to do' },
      answer: { type: 'string', description: 'If the user asked a question, the direct answer in plain language' },
      actions: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, why: { type: 'string', description: 'What changed, with numbers you checked, and the most likely cause' }, owner: { type: 'string' }, customer: { type: 'string' }, workflow: { type: 'string' }, payer: { type: 'string' } }, required: ['title', 'why', 'owner', 'customer', 'workflow'] } } }, required: ['headline', 'actions'] } },
  ];
  const lc = s => String(s || '').toLowerCase();
  const findSeg = (R, a) => R.cells.find(c => lc(c.customer) === lc(a.customer) && lc(c.workflow) === lc(a.workflow));
  function runTool(name, a, R) {
    a = a || {};
    if (name === 'get_summary') return { window_this_week: R.recentFrom + ' to ' + R.asOf, comparison: R.hasBaseline ? R.baseFrom + ' to ' + R.recentFrom : 'none, export is too short', records: R.rows, rate_name: rn, pct_all_time: lite(R.rate), pct_this_week: lite(R.rateRecent), pct_before: lite(R.rateBase), customers: R.customers, workflows: R.workflows, flagged_drops: R.issues.map(i => ({ customer: i.customer, workflow: i.workflow, sub_segment: i.payer || undefined, before_pct: lite(i.rateBase), now_pct: lite(i.rateRecent), extra_lost: i.callsLost, amount_affected: i.amountLost || undefined, top_reason: i.reason ? i.reason.reason : undefined })), flagged_improvements: R.wins.map(i => ({ customer: i.customer, workflow: i.workflow, sub_segment: i.payer || undefined, before_pct: lite(i.rateBase), now_pct: lite(i.rateRecent) })), other_flags: (R.extras || []).map(e => ({ customer: e.customer, item: e.head, detail: e.sub })), note: 'Rates leave out records that are still pending. A segment is only flagged when both windows have ' + (cfg.minReached || 25) + '+ decided records and the drop is statistically clear.' };
    if (name === 'list_segments') { const lim = Math.min(Math.max(+a.limit || 30, 1), 50); let rows = a.payers ? R.payers : R.cells; rows = rows.filter(r => (!a.customer || lc(r.customer) === lc(a.customer)) && (!a.workflow || lc(r.workflow) === lc(a.workflow))); return { total_matching: rows.length, shown: Math.min(rows.length, lim), segments: rows.slice(0, lim).map(r => ({ customer: r.customer, workflow: r.workflow, sub_segment: r.payer || undefined, records_this_week: r.recent.calls, pct_this_week: lite(r.rateRecent), pct_before: lite(r.rateBase), decided_this_week: C.reached(r.recent) })) }; }
    if (name === 'drill_down') { const d = C.drill(R, a); if (!d) return { error: 'No records for that ' + cfg.dim.customer[0] + ' and ' + cfg.dim.workflow[0] + '. Use names exactly as in get_summary.' }; return { customer: d.customer, workflow: d.workflow, sub_segment: d.payer || undefined, records: d.calls, weekly_pct: d.trend.map(t => ({ week_ending: t.weekEnding, records: t.calls, pct: lite(t.rate) })), reasons_for_failed_or_handoff: d.reasons, sub_segments: d.payers.map(p => ({ name: p.payer, pct_this_week: lite(p.rateRecent), pct_before: lite(p.rateBase), decided_this_week: p.nRecent })) }; }
    if (name === 'sample_records') { const since = a.since_days ? R.asOfMs - (+a.since_days - 1) * 864e5 : -Infinity; const l = R.calls.filter(c => lc(c.customer) === lc(a.customer) && lc(c.workflow) === lc(a.workflow) && (!a.payer || lc(c.payer) === lc(a.payer)) && (!a.outcome || c.outcome === a.outcome) && c.day >= since); const lim = Math.min(Math.max(+a.limit || 8, 1), 15); return { total_matching: l.length, shown: Math.min(l.length, lim), records: l.slice(-lim).map(c => ({ id: c.id, date: new Date(c.day).toISOString().slice(0, 10), sub_segment: c.payer || undefined, outcome: c.rawOutcome, reason: c.reason || undefined, amount: c.amt || undefined })) }; }
    return { error: 'Unknown tool ' + name };
  }
  function describe(n, a, out) {
    if (out.error) return 'No result';
    if (n === 'get_summary') return 'Read the weekly summary';
    if (n === 'list_segments') return 'Compared ' + out.shown + ' ' + (a.payers ? cfg.dim.sub[0] + ' ' : '') + 'segments' + (a.customer ? ' for ' + a.customer : '');
    if (n === 'drill_down') return 'Drilled into ' + out.customer + ', ' + E.low(out.workflow) + (out.sub_segment ? ', ' + out.sub_segment : '');
    if (n === 'sample_records') return 'Pulled ' + out.shown + ' of ' + out.total_matching + ' example ' + U[1];
    return n;
  }
  function clean(p, R) {
    const str = (v, n) => String(v == null ? '' : v).slice(0, n); const actions = [];
    (Array.isArray(p.actions) ? p.actions : []).slice(0, 12).forEach(a => {
      const cell = findSeg(R, a); if (!cell) return;
      const payer = a.payer ? (R.payers.find(x => x.customer === cell.customer && x.workflow === cell.workflow && lc(x.payer) === lc(a.payer)) || {}).payer || '' : '';
      const issue = R.issues.find(i => i.customer === cell.customer && i.workflow === cell.workflow && (i.payer || '') === payer) || R.issues.find(i => i.customer === cell.customer && i.workflow === cell.workflow);
      actions.push({ title: str(a.title, 140), why: str(a.why, 600), owner: str(a.owner, 80), customer: cell.customer, workflow: cell.workflow, payer, callsLost: issue ? issue.callsLost : 0, amountLost: issue ? issue.amountLost || 0 : 0, flagged: !!issue });
    });
    actions.sort((a, b) => (b.amountLost || 0) - (a.amountLost || 0) || b.callsLost - a.callsLost); actions.forEach((a, i) => (a.priority = i + 1));
    return { headline: str(p.headline, 400), answer: p.answer ? str(p.answer, 1500) : '', actions, tickets: R.issues.slice(0, 6).map(i => ticket(R, i)), notes: notes(R), improved: R.wins.map(w => C.issueTitle(w)), source: 'agent' };
  }
  async function runAgent(o) {
    const R = o.result; const maxTurns = o.maxTurns || 8;
    const client = o.client || makeClient(o.llm || { provider: 'anthropic', key: o.apiKey, base: (o.baseUrl || 'https://api.anthropic.com').replace(/\/$/, ''), model: o.model || 'claude-sonnet-5-5', label: 'anthropic' }, { fetchImpl: o.fetchImpl, sleep: o.sleep });
    const first = (o.question ? 'Question from the product manager: ' + String(o.question).slice(0, 500) + '\n\nInvestigate with the tools, answer it, and still include the ranked actions.' : 'Review this export and give me the plan for this week.') + '\n\nStarting summary (verify details with the tools before you rely on them):\n' + JSON.stringify(runTool('get_summary', {}, R));
    client.start(cfg.system, TOOLS, first);
    const trace = []; let plan = null; const usage = { input: 0, output: 0 };
    for (let turn = 0; turn < maxTurns && !plan; turn++) {
      const r = await client.step(); usage.input += r.usage.input; usage.output += r.usage.output;
      if (!r.calls.length) { client.nudge('Call submit_plan now with your findings.'); continue; }
      const results = [];
      for (const c of r.calls) {
        if (c.name === 'submit_plan') { plan = c.input || {}; trace.push({ tool: 'submit_plan', note: 'Plan submitted' }); results.push({ id: c.id, content: 'Received.' }); continue; }
        const out = runTool(c.name, c.input, R); trace.push({ tool: c.name, input: c.input || {}, note: describe(c.name, c.input || {}, out) });
        results.push({ id: c.id, content: JSON.stringify(out).slice(0, 5000) });
      }
      client.addResults(results);
    }
    if (!plan) { const b = basePlan(R); b.note = 'The agent did not finish, so this is the rule-based plan.'; return { plan: b, trace, usage }; }
    return { plan: clean(plan, R), trace, usage, model: client.label };
  }
  return { runAgent, basePlan, runTool, TOOLS, clean, headline, ticket };
}
module.exports = { make };
