'use strict';
// Checks the agent against scripted stand-ins for model APIs (Anthropic format and the OpenAI-compatible format used by Groq and Ollama).
// Proves the tool loop, validation, retries, hosts and digest work. Does not prove real model behaviour.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { E, A, cfg } = require('../lib/domain'); const S = require('./story');
const { resolveLLM } = require('../lib/llm'); const { handle } = require('../lib/handler'); const { runDigest, diff } = require('../lib/digest'); const { fileState } = require('../lib/state');
const { runAgent, basePlan, runTool } = A;
const CSV = fs.readFileSync(__dirname + '/../samples/' + S.sample, 'utf8'); const R = E.analyze(CSV);
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok  ' + name); };
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
function serve(fn) { const seen = []; const s = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { const body = b ? JSON.parse(b) : null; seen.push({ url: req.url, headers: req.headers, body }); const r = fn(seen.length - 1, req, body); res.statusCode = r.status || 200; if (r.headers) Object.entries(r.headers).forEach(([k, v]) => res.setHeader(k, v)); res.setHeader('content-type', 'application/json'); res.end(typeof r.json === 'string' ? r.json : JSON.stringify(r.json || {})); }); }); return { s, seen }; }
const i0 = R.issues[0], i1 = R.issues[1];
const PLAN = { headline: 'Two segments slipped.', actions: [
  { title: 'Fix the first one', why: 'The rate fell.', owner: 'Team', customer: i0.customer, workflow: i0.workflow, payer: i0.payer },
  { title: 'Invented customer', why: 'Does not exist.', owner: 'Nobody', customer: 'Ghost Health', workflow: 'Nothing' },
  { title: 'Fix the second one', why: 'Another drop.', owner: 'Team', customer: i1.customer.toLowerCase(), workflow: i1.workflow.toLowerCase(), payer: i1.payer.toLowerCase() }] };
const anth = (...blocks) => ({ json: { content: blocks, usage: { input_tokens: 100, output_tokens: 50 } } });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const oa = (...calls) => ({ json: { choices: [{ message: { role: 'assistant', content: null, tool_calls: calls.map(([id, name, input]) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(input) } })) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } } });
const noSleep = () => Promise.resolve();
const groq = base => ({ provider: 'groq', key: 'k', base, model: 'm', label: 'g' });
(async () => {
  await t('tools return real numbers from the export', () => {
    const s = runTool('get_summary', {}, R); assert.equal(s.flagged_drops.length, S.issues.length); assert.equal(s.flagged_improvements.length, 1); assert.match(s.flagged_drops[0].top_reason, S.issues[0].reason);
    const d = runTool('drill_down', { customer: i0.customer, workflow: i0.workflow, payer: i0.payer }, R); assert.equal(d.weekly_pct.length, 4); assert(d.reasons_for_failed_or_handoff.length > 0);
    const c = runTool('sample_records', { customer: i0.customer, workflow: i0.workflow, payer: i0.payer, outcome: 'failed', since_days: 7, limit: 3 }, R); assert(c.shown <= 3 && c.shown > 0); assert(c.records.every(x => S.idRe.test(x.id) && x.date >= R.recentFrom));
    assert(runTool('drill_down', { customer: 'X', workflow: 'Y' }, R).error); assert(runTool('nope', {}, R).error);
    assert(runTool('list_segments', { payers: true, customer: i1.customer }, R).segments.every(x => x.customer === i1.customer));
  });
  await t('settings: groq key picks groq; local endpoint needs no key; nothing set means off', () => {
    const g = resolveLLM({ GROQ_API_KEY: 'k' }); assert.equal(g.provider, 'groq'); assert.equal(g.model, 'openai/gpt-oss-120b'); assert.equal(resolveLLM({ LLM_BASE_URL: 'http://localhost:11434/v1', LLM_MODEL: 'llama3.1' }).enabled, true); assert.equal(resolveLLM({}).enabled, false); assert.equal(resolveLLM({ ANTHROPIC_API_KEY: 'k' }).provider, 'anthropic');
  });
  await t('anthropic format: tools run, results go back, plan is validated and numbers recomputed', async () => {
    const { s, seen } = serve(i => [anth(use('a1', 'get_summary', {}), use('a2', 'list_segments', { payers: true })), anth(use('b1', 'drill_down', { customer: i0.customer, workflow: i0.workflow, payer: i0.payer })), anth(use('c1', 'submit_plan', PLAN))][i]);
    const base = await listen(s); const out = await runAgent({ result: R, llm: { provider: 'anthropic', key: 'test-key', base, model: 'm', label: 'a' }, sleep: noSleep }); s.close();
    assert.equal(seen.length, 3); assert.equal(seen[0].headers['x-api-key'], 'test-key'); assert.equal(seen[0].url, '/v1/messages');
    const tr = seen[2].body.messages.slice(-1)[0].content[0]; assert.equal(tr.type, 'tool_result'); assert.equal(tr.tool_use_id, 'b1'); assert(JSON.parse(tr.content).weekly_pct);
    assert.equal(out.plan.actions.length, 2, 'the invented customer is dropped'); assert.equal(out.plan.actions[0].customer, i0.customer); assert.equal(out.plan.actions[0].callsLost, i0.callsLost); assert.equal(out.plan.actions[1].customer, i1.customer); assert.equal(out.plan.actions[1].payer, i1.payer); assert.equal(out.plan.actions[1].flagged, true);
    assert.equal(out.plan.tickets.length, S.issues.length); assert.equal(out.plan.notes.length, R.customers.length); assert.equal(out.usage.input, 300);
  });
  await t('tickets and notes come from the data, not the model, and quote real ids', async () => {
    const { s } = serve(() => oa(['c', 'submit_plan', { headline: 'h', actions: [], notes: ['I made this up'] }])); const base = await listen(s); const out = await runAgent({ result: R, llm: groq(base), sleep: noSleep }); s.close();
    const tk = out.plan.tickets[0]; assert.match(tk.body, /Examples to review: /); const ids = tk.body.split('Examples to review: ')[1].split('\n')[0].split(', '); assert(ids.length > 0 && ids.every(id => R.calls.some(c => c.id === id)));
    assert(!out.plan.notes.some(x => /made this up/.test(x.body))); assert(out.plan.notes.every(x => x.body.startsWith('Hi ')));
  });
  await t('openai-compatible format (Groq, Ollama): tool calls parsed, results sent as tool messages', async () => {
    const { s, seen } = serve(i => [oa(['c1', 'list_segments', { limit: 3 }]), oa(['c2', 'submit_plan', PLAN])][i]);
    const base = await listen(s); const out = await runAgent({ result: R, llm: { provider: 'groq', key: 'gsk_test', base, model: 'openai/gpt-oss-120b', label: 'groq' }, sleep: noSleep }); s.close();
    assert.equal(seen[0].url, '/chat/completions'); assert.equal(seen[0].headers.authorization, 'Bearer gsk_test'); assert.equal(seen[0].body.messages[0].role, 'system'); assert.equal(seen[0].body.tools[0].type, 'function'); assert.equal(seen[0].body.reasoning_effort, 'low');
    const m = seen[1].body.messages; const tm = m[m.length - 1]; assert.equal(tm.role, 'tool'); assert.equal(tm.tool_call_id, 'c1'); assert.equal(JSON.parse(tm.content).shown, 3); assert.equal(out.plan.source, 'agent'); assert.equal(out.trace.length, 2);
  });
  await t('no key header to a local endpoint that needs none', async () => { const { s, seen } = serve(() => oa(['c', 'submit_plan', PLAN])); const base = await listen(s); await runAgent({ result: R, llm: { provider: 'openai', key: '', base, model: 'llama3.1', label: 'o' }, sleep: noSleep }); s.close(); assert.equal(seen[0].headers.authorization, undefined); });
  await t('rate limit (429) is retried; a 400 about reasoning_effort is retried without it', async () => {
    let a = serve(i => i === 0 ? { status: 429, headers: { 'retry-after': '0' }, json: {} } : oa(['c', 'submit_plan', PLAN])); let base = await listen(a.s); let out = await runAgent({ result: R, llm: groq(base), sleep: noSleep }); a.s.close(); assert.equal(a.seen.length, 2); assert.equal(out.plan.source, 'agent');
    a = serve(i => i === 0 ? { status: 400, json: {} } : oa(['c', 'submit_plan', PLAN])); base = await listen(a.s); await runAgent({ result: R, llm: { provider: 'groq', key: 'k', base, model: 'openai/gpt-oss-20b', label: 'g' }, sleep: noSleep }); a.s.close(); assert.equal(a.seen[1].body.reasoning_effort, undefined);
  });
  await t('bad key gives a plain error; a model that never submits falls back to the rule plan', async () => {
    let a = serve(() => ({ status: 401, json: {} })); let base = await listen(a.s); await assert.rejects(runAgent({ result: R, llm: groq(base), sleep: noSleep }), /failed \(401\)/); a.s.close();
    a = serve(() => oa()); base = await listen(a.s); const out = await runAgent({ result: R, llm: groq(base), maxTurns: 3, sleep: noSleep }); a.s.close(); assert.equal(out.plan.source, 'rules'); assert.equal(out.plan.actions.length, S.issues.length);
  });
  await t('question is passed through and the answer comes back', async () => { const { s, seen } = serve(() => oa(['q', 'submit_plan', { headline: 'h', answer: 'Only one customer is affected.', actions: [] }])); const base = await listen(s); const out = await runAgent({ result: R, question: 'Is this a problem for every customer?', llm: groq(base), sleep: noSleep }); s.close(); assert(/problem for every customer/.test(seen[0].body.messages[1].content)); assert.equal(out.plan.answer, 'Only one customer is affected.'); });
  await t('rule-based plan: ranked, with tickets, notes and the improvement', () => { const p = basePlan(R); assert.equal(p.actions.length, S.issues.length); assert.equal(p.notes.length, R.customers.length); assert.equal(p.improved.length, 1); assert.match(p.headline, new RegExp(S.issues.length + ' segments slipped')); assert.match(p.headline, S.headline); });
  await t('a calm week gets an honest plan with no invented problems', () => { const calm = E.analyze(S.mini.head + '\n' + S.mini.row('2026-12-01', 'A', 'W', 'P', S.mini.ok, '') + '\n' + S.mini.row('2026-12-08', 'A', 'W', 'P', S.mini.ok, '')); const p = basePlan(calm); assert.equal(p.actions.length, 0); assert.equal(p.tickets.length, 0); });
  await t('handler: ping, no-model fallback, access code, size limit, key never exposed', async () => {
    let r = await handle({ method: 'GET' }, {}); assert.equal(r.body.enabled, false);
    r = await handle({ method: 'GET' }, { GROQ_API_KEY: 'secret-key', ACCESS_CODE: 'x' }); assert.equal(r.body.provider, 'groq'); assert.equal(r.body.needsCode, true); assert(!JSON.stringify(r.body).includes('secret-key'));
    r = await handle({ method: 'POST', body: { csv: CSV } }, {}); assert.equal(r.status, 200); assert.equal(r.body.mode, 'rules');
    r = await handle({ method: 'POST', body: { csv: CSV } }, { GROQ_API_KEY: 'k', ACCESS_CODE: 'sesame' }); assert.equal(r.status, 401);
    r = await handle({ method: 'POST', body: { csv: 'x'.repeat(1500001) } }, {}); assert.equal(r.status, 413); r = await handle({ method: 'POST', body: { csv: 'a,b\n1,2' } }, {}); assert.equal(r.status, 400);
  });
  await t('handler: a failing model falls back to the rule plan with the error shown; per-address limit', async () => {
    const { s } = serve(() => ({ status: 401, json: {} })); const base = await listen(s); let r = await handle({ method: 'POST', body: { csv: CSV }, headers: { 'x-forwarded-for': '9.9.9.9' } }, { LLM_PROVIDER: 'openai', LLM_BASE_URL: base, LLM_API_KEY: 'bad', LLM_MODEL: 'm' }, { sleep: noSleep }); s.close(); assert.equal(r.body.mode, 'rules'); assert(/failed \(401\)/.test(r.body.error));
    const env = { RUNS_PER_HOUR: '2', LLM_BASE_URL: 'http://127.0.0.1:1', LLM_PROVIDER: 'openai', LLM_MODEL: 'm' }; let last; for (let i = 0; i < 3; i++) last = await handle({ method: 'POST', body: { csv: CSV }, headers: { 'x-forwarded-for': '7.7.7.7' } }, env, { sleep: noSleep }); assert.equal(last.status, 429);
  });
  await t('digest: first run, then a later run reports what changed since', async () => {
    let data = CSV; const slack = []; const file = path.join(os.tmpdir(), 'dh-state-' + cfg.id + '-' + process.pid + '.json'); try { fs.unlinkSync(file); } catch (e) {} const state = fileState(file);
    const s = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { if (req.url === '/data.csv') { res.setHeader('content-type', 'text/csv'); return res.end(data); } slack.push(JSON.parse(b)); res.end('ok'); }); }); const base = await listen(s);
    const env = { DATA_URL: base + '/data.csv', SLACK_WEBHOOK_URL: base + '/hook' };
    const a = await runDigest({ env, state }); assert.equal(a.posted, true); assert.equal(a.changes, null); assert.equal(a.issues, S.issues.length); assert(/First run/.test(slack[0].text)); assert(/Drafts only/.test(slack[0].text)); assert(slack[0].text.includes(cfg.ui.extrasTitle));
    const lines = CSV.split('\n'); const drop = new Set(R.calls.filter(c => c.customer === i0.customer && c.workflow === i0.workflow && c.payer === i0.payer && c.day >= Date.parse(R.recentFrom + 'T00:00:00Z')).map(c => c.line - 1));
    data = lines.filter((l, i) => !drop.has(i)).join('\n');
    const b = await runDigest({ env, state }); s.close(); assert.equal(b.issues, S.issues.length - 1, 'one segment no longer flagged'); assert.equal(b.changes.resolved.length, 1); assert(/no longer flagged/.test(slack[1].text)); assert.equal(b.changes.stillOpen.length, S.issues.length - 1);
  });
  await t('digest errors: missing URL, bad status, token required', async () => {
    await assert.rejects(runDigest({ env: {} }), /DATA_URL/); await assert.rejects(runDigest({ env: { DATA_URL: 'http://x' }, fetchImpl: async () => ({ ok: false, status: 404 }) }), /404/);
    let r = await handle({ method: 'POST', headers: {}, route: 'digest' }, {}); assert.equal(r.status, 503); r = await handle({ method: 'POST', headers: { 'x-digest-token': 'no' }, route: 'digest' }, { DIGEST_TOKEN: 'yes', DATA_URL: 'http://x' }); assert.equal(r.status, 401);
  });
  await t('cloudflare worker: routes the API, falls through to assets', async () => {
    const w = require('../worker.js'); const assets = { fetch: async () => new Response('<html>page</html>') };
    let r = await w.fetch(new Request('https://x.dev/api/agent'), { ASSETS: assets, GROQ_API_KEY: 'k' }); assert.equal((await r.json()).provider, 'groq');
    r = await w.fetch(new Request('https://x.dev/api/agent', { method: 'POST', body: JSON.stringify({ csv: CSV }) }), { ASSETS: assets }); assert.equal((await r.json()).mode, 'rules'); r = await w.fetch(new Request('https://x.dev/'), { ASSETS: assets }); assert.match(await r.text(), /page/);
  });
  await t('self-hosted server: serves the page and the API, blocks path tricks', async () => {
    const { server } = require('../server.js'); const base = await listen(server); let r = await fetch(base + '/'); assert.equal(r.status, 200); assert(new RegExp(cfg.product).test(await r.text()));
    r = await fetch(base + '/samples/' + S.sample); assert.equal(r.status, 200); r = await fetch(base + '/api/agent'); assert.equal((await r.json()).enabled, false);
    r = await fetch(base + '/api/agent', { method: 'POST', body: JSON.stringify({ csv: CSV }) }); assert.equal((await r.json()).mode, 'rules'); r = await fetch(base + '/../package.json'); assert.equal(r.status, 404); r = await fetch(base + '/healthz'); assert.equal(await r.text(), 'ok'); server.close();
  });
  await t('live feed: off without a URL, needs an access code, returns the export to the right code only', async () => {
    let r = await handle({ method: 'GET', headers: {}, route: 'feed' }, {}); assert.equal(r.status, 404);
    r = await handle({ method: 'GET', headers: {}, route: 'feed' }, { DATA_URL: 'http://x' }); assert.equal(r.status, 503);
    r = await handle({ method: 'GET', headers: { 'x-access-code': 'no' }, route: 'feed' }, { DATA_URL: 'http://x', ACCESS_CODE: 'yes' }); assert.equal(r.status, 401);
    const seen = []; const fetchImpl = async (u, o) => { seen.push([u, o]); return { ok: true, status: 200, text: async () => CSV }; };
    r = await handle({ method: 'GET', headers: { 'x-access-code': 'yes' }, route: 'feed' }, { DATA_URL: 'http://x/d.csv', DATA_AUTH: 'Bearer z', ACCESS_CODE: 'yes' }, { fetchImpl }); assert.equal(r.status, 200); assert.equal(r.body.csv, CSV); assert.equal(seen[0][0], 'http://x/d.csv'); assert.equal(seen[0][1].headers.authorization, 'Bearer z');
    r = await handle({ method: 'GET', headers: { 'x-access-code': 'yes' }, route: 'feed' }, { DATA_URL: 'http://x', ACCESS_CODE: 'yes' }, { fetchImpl: async () => ({ ok: false, status: 500 }) }); assert.equal(r.status, 502);
    r = await handle({ method: 'GET' }, { DATA_URL: 'http://x', ACCESS_CODE: 'y' }); assert.equal(r.body.feed, true); r = await handle({ method: 'GET' }, { DATA_URL: 'http://x' }); assert.equal(r.body.feed, false);
  });
  await t('cross-origin: preflight answered and CORS headers present on server and worker; origin can be locked', async () => {
    const { server } = require('../server.js'); const base = await listen(server); let r = await fetch(base + '/api/agent', { method: 'OPTIONS' }); assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), '*'); assert(/x-access-code/.test(r.headers.get('access-control-allow-headers')));
    r = await fetch(base + '/api/agent'); assert.equal(r.headers.get('access-control-allow-origin'), '*'); server.close();
    const w = require('../worker.js'); r = await w.fetch(new Request('https://x.dev/api/agent', { method: 'OPTIONS' }), { ALLOWED_ORIGIN: 'https://me.github.io' }); assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), 'https://me.github.io');
    r = await w.fetch(new Request('https://x.dev/api/feed', { headers: { 'x-access-code': 'a' } }), { DATA_URL: 'http://x', ACCESS_CODE: 'b' }); assert.equal(r.status, 401); assert.equal(r.headers.get('access-control-allow-origin'), '*');
  });
  await t('diff: new, resolved and still-open issues', () => { const d = diff({ open: [i0.customer + ' | ' + i0.workflow + ' | ' + i0.payer, 'Gone | W | '] }, R); assert.equal(d.stillOpen.length, 1); assert.equal(d.newIssues.length, S.issues.length - 1); assert.equal(d.resolved.length, 1); });
  console.log(n + ' agent tests passed');
})().catch(e => { console.error(e); process.exit(1); });
