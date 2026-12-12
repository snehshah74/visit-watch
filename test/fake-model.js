'use strict';
// Scripted stand-in for an OpenAI-compatible model API. For browser tests only. Not a real model.
const http = require('http');
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
http.createServer((req, res) => { let body = ''; req.on('data', c => body += c); req.on('end', () => {
  const m = JSON.parse(body), q = /Question from/.test(m.messages[1].content);
  const steps = [[call('t1', 'get_open_requests', { unit: '5A' }), call('t1b', 'get_history', { unit: '5A' })], [call('t2', 'list_vendors', { trade: 'hvac' })],
    [call('t3', 'submit_triage', { trade: 'hvac', urgency: 'Urgent', vendor_id: 'V2', why: 'Third outage in a month, so ask for the cause.', answer: q ? 'Yes, this is a repeat of WO-2288.' : '', questions: ['What does the thermostat show?'] })]];
  const step = steps[Math.min(m.messages.filter(x => x.role === 'tool').length, 2)];
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: step } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
}); }).listen(+process.env.FAKE_PORT || 5702);
