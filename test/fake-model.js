'use strict';
// Scripted stand-in for an OpenAI-compatible model API. For browser tests only. Not a real model.
const http = require('http'), fs = require('fs');
const { E } = require('../lib/domain'); const S = require('./story');
const R = E.analyze(fs.readFileSync(__dirname + '/../samples/' + S.sample, 'utf8')); const a = R.issues[0], b = R.issues[1] || R.issues[0];
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
http.createServer((req, res) => { let body = ''; req.on('data', c => body += c); req.on('end', () => {
  const m = JSON.parse(body); const q = /Question from/.test(m.messages[1].content);
  const steps = [
    [call('t1', 'drill_down', { customer: a.customer, workflow: a.workflow, payer: a.payer })],
    [call('t2', 'sample_records', { customer: b.customer, workflow: b.workflow, payer: b.payer, outcome: 'failed', since_days: 7, limit: 3 })],
    [call('t3', 'submit_plan', { headline: S.fakeHeadline, answer: q ? S.fakeAnswer : '', actions: [a, b].map((x, i) => ({ title: 'Look at ' + x.workflow + ' for ' + x.customer, why: 'The rate fell and "' + (x.reason ? x.reason.reason : 'no reason') + '" grew.', owner: 'Team', customer: x.customer, workflow: x.workflow, payer: x.payer })) })],
  ];
  const step = steps[Math.min(m.messages.filter(x => x.role === 'tool').length, 2)];
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: step } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })); }); }).listen(+process.env.FAKE_PORT || 4556, () => console.log('fake model on ' + (process.env.FAKE_PORT || 4556)));
