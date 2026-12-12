'use strict';
// Triage rules for resident maintenance messages. Runs in the browser and on the server.
// The sample roster, open requests and history are invented.

const TRADES = ['plumbing', 'electrical', 'hvac', 'appliance', 'locks', 'pest', 'roofing', 'general', 'none'];
const URGENCY = ['Emergency', 'Urgent', 'Routine'];
const LABEL = { plumbing: 'Plumbing', electrical: 'Electrical', hvac: 'HVAC', appliance: 'Appliance', locks: 'Locks and doors', pest: 'Pest control', roofing: 'Roofing', general: 'General repair', none: 'Not maintenance' };
const TARGET = { Emergency: 'within 1 hour', Urgent: 'today', Routine: 'within 3 business days' };

const KW = {
  plumbing: 'leak leaking leaks drip dripping faucet toilet clog clogged drain sink pipe pipes burst "water heater" "hot water" shower tub sewage sewer "backed up" flood flooded "water coming" "water through" shutoff',
  electrical: 'outlet outlets power breaker light lights bulb sparks spark wiring switch flicker flickering "no power" panel fixture "power out" electrical',
  hvac: 'ac "a/c" "air conditioning" "air conditioner" heat heater heating furnace thermostat vent vents cooling hvac "no cooling" "not cooling"',
  appliance: 'fridge refrigerator freezer dishwasher oven stove range washer dryer microwave disposal',
  locks: '"locked out" lockout key keys lock deadbolt fob "door lock" "front door"',
  pest: 'roach roaches cockroach cockroaches ants mice mouse rat rats "bed bugs" bedbugs wasp wasps bees termites rodent',
  roofing: 'roof shingle shingles skylight gutter gutters',
  general: 'door window windows screen paint drywall cabinet hinge carpet blinds mold smoke-detector "smoke alarm" "smoke detector" "carbon monoxide" floor tile',
  none: 'rent lease parking noise neighbor neighbors "move out" renewal pay payment deposit refund package',
};
const WORDS = {}; Object.keys(KW).forEach(t => { WORDS[t] = (KW[t].match(/"[^"]+"|\S+/g) || []).map(s => s.replace(/"/g, '')); });
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const has = (text, w) => new RegExp('(^|[^a-z])' + esc(w) + '([^a-z]|$)', 'i').test(text);

const EMERGENCY = [
  { kind: 'gas', re: /(smell|smells|smelling)\s+(of\s+|like\s+)?(natural\s+)?gas|gas\s+(leak|smell|odor)|rotten egg/i, label: 'Gas smell', trade: 'none', safety: 'Leave the unit now and take everyone with you. Do not use switches, lighters or phones inside. Call 911 and the gas utility from outside.' },
  { kind: 'co', re: /carbon monoxide|\bco\s+(alarm|detector)\b[^.]*\b(going off|sounding|beeping)|\bco\s+alarm\b/i, label: 'Carbon monoxide alarm', trade: 'general', safety: 'Get everyone outside into fresh air now and call 911. Do not go back in until the fire department clears the unit.', skip: /(low battery|chirp)/i },
  { kind: 'fire', re: /\bfire\b|smoke(?!\s*(alarm|detector))|burning smell|smells? like burning|\bsparks?\b|sparking|arcing/i, label: 'Fire, smoke or sparks', trade: 'electrical', safety: 'If there is fire or heavy smoke, get out and call 911. If it is only a burning smell from an outlet, stop using it and switch off its breaker if you can reach it safely.', skip: /(smoke|fire)\s*(alarm|detector).*(chirp|beep|battery)|(chirp|beep|battery).*(smoke|fire)\s*(alarm|detector)/i },
  { kind: 'flood', re: /flood|burst pipe|pipe burst|water\s+(is\s+)?(pouring|gushing|everywhere)|water\s+(is\s+)?(coming|dripping|leaking|pouring)\s+(down\s+)?(through|from)\s+(the\s+|my\s+)?(\w+\s+)?(ceiling|light)|water[^.]*\b(onto|on|into)\s+(the\s+|my\s+)?(light|fixture|outlet|electrical|panel)|ceiling\s+(is\s+)?(collaps|sagging)|through\s+(the|my)\s+ceiling/i, label: 'Flooding or water through the ceiling', trade: 'plumbing', safety: 'If you can reach it safely, shut off the water at the valve under the nearest sink or at the main. Keep away from outlets and light fixtures that are wet.' },
  { kind: 'sewage', re: /sewage|sewer\s+backup|raw\s+sewage/i, label: 'Sewage backup', trade: 'plumbing', safety: 'Stop using sinks, toilets and showers. Keep children and pets out of the affected room.' },
  { kind: 'security', re: /break[- ]?in|broke\s+into|broken\s+(door|lock|window)|(door|lock)\s+(won'?t|doesn'?t|will not|does not)\s+lock|someone\s+(is\s+)?(trying|tried)\s+to\s+(get|break)/i, label: 'Unit cannot be secured', trade: 'locks', safety: 'If someone may still be inside or nearby, go somewhere safe and call 911.' },
];

function clean(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
function detectUnit(t) {
  const m = t.match(/\b(?:unit|apt\.?|apartment|suite)\s*#?\s*([0-9]{1,4}[A-Za-z]?)\b/i) || t.match(/#\s*([0-9]{1,4}[A-Za-z]?)\b/) || t.match(/\b([0-9]{1,2}[A-Ha-h])\b/);
  return m ? m[1].toUpperCase() : '';
}
function scoreTrades(t) {
  const out = {}; Object.keys(WORDS).forEach(k => { let s = 0; WORDS[k].forEach(w => { if (has(t, w)) s += w.includes(' ') ? 2 : 1; }); out[k] = s; });
  return out;
}
function summarize(t) {
  let s = t.replace(/^(hi|hello|hey|good (morning|afternoon|evening))[\s,.!-]*/i, '').replace(/^(this is [^.]*\.\s*)/i, '').replace(/\b(please|thanks|thank you)[.!]*\s*$/i, '').trim();
  const first = s.split(/(?<=[.!?])\s+/).slice(0, 2).join(' '); s = first.length > 160 ? first.slice(0, 157).replace(/\s+\S*$/, '') + '…' : first;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function triage(message, data) {
  data = data || SAMPLE; const text = clean(message), low = text.toLowerCase();
  const unit = detectUnit(text), common = /hallway|lobby|stairwell|parking|laundry room|elevator|gym|pool|mailroom|garage|courtyard|outside (of )?(my |the )?(unit|building|door)/i.test(text);
  const scores = scoreTrades(low); const ranked = Object.keys(scores).filter(k => scores[k] > 0).sort((a, b) => scores[b] - scores[a]);
  let trade = ranked[0] || 'general', secondary = ranked.find(k => k !== trade && k !== 'none') || null;
  const flags = []; let urgency = 'Routine', safety = null, safetyKind = null, hazard = false;
  EMERGENCY.forEach(e => { if (e.re.test(text) && !(e.skip && e.skip.test(text))) { if (!safety) { safety = e.safety; safetyKind = e.kind; } flags.push(e.label); hazard = true; if (e.kind === 'gas') trade = 'none'; else if (trade !== 'none' || e.trade !== 'none') { if (e.kind === 'flood' || e.kind === 'sewage' || e.kind === 'security') trade = e.trade; else if (e.kind === 'fire' && scores.electrical >= 0) trade = 'electrical'; else trade = trade === 'none' ? e.trade : trade; } } });
  if (hazard) urgency = 'Emergency';
  if (hazard && safetyKind === 'flood' && /light|outlet|fixture|electric|switch/i.test(text)) { secondary = 'electrical'; flags.push('Water near electrical'); }
  const cold = /freez|below zero|snow|\b[0-3]?\d\s*(degrees|°)|cold (outside|out)|winter/i.test(text);
  const heat = /\b(8[5-9]|9\d|10\d)\s*(degrees|°|f\b)|heat wave|heatwave|sweltering|boiling/i.test(text);
  if (!hazard) {
    if (/no heat|heat (is |isn'?t|is not|not|stopped|won'?t|doesn'?t)|heater (is |isn'?t|is not|not|stopped|broke)|furnace (is |isn'?t|is not|not|stopped|broke)/i.test(text)) { trade = 'hvac'; urgency = cold ? 'Emergency' : 'Urgent'; if (cold) flags.push('No heat in cold weather'); }
    else if (/(ac|a\/c|air condition\w*|cooling)\s*(is\s+|isn'?t\s+|is not\s+|not\s+|stopped\s+|won'?t\s+|doesn'?t\s+|has stopped\s+)?(work|cool|run|turn|blow)/i.test(text) || /no (ac|a\/c|cooling|air conditioning)/i.test(text)) { trade = 'hvac'; urgency = heat ? 'Urgent' : 'Urgent'; if (heat) { const dg = text.match(/\b(8[5-9]|9\d|10\d)\s*(degrees|°)/i); flags.push(dg ? dg[1] + ' degrees inside' : 'Very hot inside'); } }
    else if (/no hot water|hot water (is |isn'?t|is not|not|stopped|won'?t)|water heater (is |isn'?t|is not|not|stopped|broke|leak)/i.test(text)) { trade = 'plumbing'; urgency = 'Urgent'; }
    else if (/(fridge|refrigerator|freezer)[^.]*\b(not cool|stopped cool|isn'?t cool|warm|spoil|not working|stopped working|dead)/i.test(text)) { trade = 'appliance'; urgency = 'Urgent'; flags.push('Food at risk'); }
    else if (/locked out|lock(ed)? myself out|keys? (are |is )?(inside|locked)|lost (my )?keys?/i.test(text)) { trade = 'locks'; urgency = 'Urgent'; flags.push('Resident locked out'); }
    else if (/no power|power (is )?out|lost power|breaker (keeps )?(trip|tripping|won'?t)/i.test(text)) { trade = 'electrical'; urgency = 'Urgent'; }
    else if (/toilet[^.]*(won'?t flush|not flush|clogged|overflow|backing)|only (toilet|bathroom)/i.test(text)) { trade = 'plumbing'; urgency = 'Urgent'; }
    else if (/\b(active|steady|running|constant)\b[^.]*\bleak|leak[^.]*\b(getting worse|growing|spreading|all day)/i.test(text)) { trade = 'plumbing'; urgency = 'Urgent'; }
    else if (/bed ?bugs?/i.test(text)) { trade = 'pest'; urgency = 'Urgent'; }
    else if (/(stove|oven|range)[^.]*(not working|won'?t (turn|light|heat)|broke|dead)/i.test(text)) { trade = 'appliance'; urgency = 'Urgent'; }
    else if (trade === 'none') urgency = 'Routine';
  }
  if (/(smoke|co)\s*(alarm|detector)/i.test(text) && /chirp|beep|battery/i.test(text) && !hazard) { trade = 'general'; urgency = 'Routine'; flags.push('Alarm battery'); }
  // vulnerable people raise routine issues that affect heat, cooling, power or water to urgent
  const vulnerable = /\b(baby|infant|newborn|toddler|elderly|oxygen|dialysis|wheelchair|disabled|medical (equipment|device)|pregnant)\b/i.test(text);
  if (vulnerable) { flags.push('Vulnerable household'); if (urgency === 'Routine' && /(heat|cool|ac|power|water|toilet|fridge)/i.test(low)) urgency = 'Urgent'; }
  const repeat = /\b(again|third time|second time|3rd time|2nd time|still (not|isn'?t|broken|doesn'?t|leaking)|keeps? (breaking|happening|going|tripping|leaking)|every (day|week|night)|for (weeks|months))\b/i.test(text);
  if (repeat) flags.push('Repeat issue');
  const pets = /\b(dog|dogs|cat|cats|puppy|kitten|pet|pets)\b/i.test(text), permission = /(permission|okay|ok|fine|free) to enter|(you|they) can (come in|enter)|(not home|at work|away)[^.]*(enter|come in|key)|lockbox/i.test(text), callFirst = /call (me )?(first|before)|knock/i.test(text);
  const access = { pets, permission, callFirst, line: [permission ? 'Resident gave permission to enter' : 'No permission to enter given', pets ? 'pet in the unit' : '', callFirst ? 'call before arriving' : ''].filter(Boolean).join('; ') };
  const photo = /photo|picture|attached|video|pic\b/i.test(text);
  const sentences = text.split(/[.!?]+/).filter(Boolean).length;
  const questions = [];
  if (!unit && !common && trade !== 'none') questions.push('Which unit is this in?');
  if (!access.permission && !access.callFirst && trade !== 'none' && !hazard) questions.push('Can we enter if you are not home?');
  if (!photo && ['plumbing', 'electrical', 'appliance', 'roofing', 'general'].includes(trade) && urgency !== 'Emergency') questions.push('Can you send a photo or short video?');
  if (trade === 'hvac' && !/thermostat/i.test(text)) questions.push('What does the thermostat show?');
  if (trade === 'none') questions.length = 0;
  const open = (data.open || []).find(o => o.unit === unit && unit && (o.trade === trade || (common && o.area === 'common')) && o.status !== 'Done') || null;
  const hist = (data.history || []).filter(h => h.unit === unit && unit && h.trade === trade);
  if (hist.length >= 2 && !flags.includes('Repeat issue')) flags.push('Repeat issue');
  const vendors = pickVendors(data.vendors || [], trade, urgency);
  const base = { trade, secondary, urgency, unit, common, summary: summarize(text), flags: Array.from(new Set(flags)), safety, safetyKind, access, questions: questions.slice(0, 3), duplicate: open, history: hist, vendors, vendor: vendors[0] || null, repeat: repeat || hist.length >= 2 };
  return finalize(base, null);
}

function pickVendors(vendors, trade, urgency) {
  if (trade === 'none') return [];
  return vendors.filter(v => v.trades.includes(trade) && (urgency !== 'Emergency' || v.emergency)).sort((a, b) => a.resp - b.resp || b.ontime - a.ontime);
}
function lines(r) {
  const where = r.common ? 'common area' + (r.unit ? ' near ' + r.unit : '') : r.unit ? 'unit ' + r.unit : 'unit not given';
  return where;
}
// Texts are written from the fields, never by the model.
function finalize(r, why) {
  const t = TARGET[r.urgency];
  r.target = t; r.label = r.safetyKind === 'gas' ? 'Gas emergency' : LABEL[r.trade]; r.why = why || '';
  if (r.safetyKind === 'gas' || r.trade === 'none') r.vendor = null;
  const ve = r.vendor;
  if (r.safetyKind === 'gas') {
    r.dispatchText = '';
    r.residentReply = r.safety + ' Once the gas utility says the unit is safe, reply here and we will send a technician to check the appliance.';
  } else if (r.trade === 'none') {
    r.dispatchText = '';
    r.residentReply = 'Thanks for your message. This is a question for the leasing office rather than maintenance, so I have passed it on. They will reply during office hours.';
  } else {
    r.dispatchText = (ve ? 'To ' + ve.name + ':\n' : 'No vendor on the roster covers ' + r.label.toLowerCase() + (r.urgency === 'Emergency' ? ' with emergency service' : '') + '. Call the on-call manager.\n') +
      r.urgency.toUpperCase() + ' ' + r.label.toLowerCase() + ' request, ' + lines(r) + '.\n' +
      'Issue: ' + r.summary + '\n' + (r.flags.length ? 'Notes: ' + r.flags.join(', ').toLowerCase() + '.\n' : '') +
      'Access: ' + r.access.line + '.\n' + (r.repeat ? 'This has happened before here. Please find the cause, not just a reset, and send a note on what you found.\n' : '') +
      'Please arrive ' + t + ' and reply with your ETA.';
    r.residentReply = (r.safety ? r.safety + '\n\n' : '') + (r.duplicate ? 'We already have an open request for this in ' + (r.unit || 'your building') + ' (' + r.duplicate.id + '). I added your message to it, so you do not need to send another. ' : 'Thanks for letting us know. ') +
      (ve ? 'A technician from ' + ve.name + ' will come ' + t + '. ' : 'We are arranging a technician now. ') + (r.questions.length ? 'To help them: ' + r.questions.join(' ') : '');
  }
  return r;
}

const ruleSummary = r => r.urgency + ' ' + r.label.toLowerCase() + (r.unit ? ' in ' + r.unit : '');

// Optional vendor roster upload: vendor,trades,emergency,response_hours,on_time_percent
function parseVendors(csv) {
  const lines = String(csv || '').split(/\r?\n/).filter(l => l.trim()); if (lines.length < 2) return { error: 'The vendor file needs a header row and at least one vendor.' };
  const d = [',', '\t', ';', '|'].sort((a, b) => lines[0].split(b).length - lines[0].split(a).length)[0];
  const head = lines[0].split(d).map(s => s.trim().toLowerCase().replace(/[^a-z]/g, '')); const col = n => head.findIndex(h => n.includes(h));
  const ci = { name: col(['vendor', 'name', 'company']), trades: col(['trades', 'trade', 'services']), em: col(['emergency', 'afterhours', 'emergencyservice']), resp: col(['responsehours', 'response', 'responsehrs']), ont: col(['ontimepercent', 'ontime', 'reliability']) };
  if (ci.name < 0 || ci.trades < 0) return { error: 'Missing a vendor and a trades column. Found: ' + lines[0] + '.' };
  const out = []; lines.slice(1).forEach((l, i) => { const p = l.split(d).map(s => s.trim().replace(/^"|"$/g, '')); const tr = (p[ci.trades] || '').toLowerCase().split(/[\/+&|,]| and /).map(s => s.trim()).map(s => /plumb/.test(s) ? 'plumbing' : /elec/.test(s) ? 'electrical' : /hvac|heat|air/.test(s) ? 'hvac' : /appl/.test(s) ? 'appliance' : /lock|door/.test(s) ? 'locks' : /pest/.test(s) ? 'pest' : /roof/.test(s) ? 'roofing' : /general|handy/.test(s) ? 'general' : '').filter(Boolean); if (p[ci.name] && tr.length) out.push({ id: 'V' + (i + 1), name: p[ci.name], trades: tr, emergency: /^(y|yes|true|1)/i.test(p[ci.em] || ''), resp: +p[ci.resp] || 8, ontime: +p[ci.ont] || 85 }); });
  return out.length ? { vendors: out } : { error: 'No vendor rows could be read. Use trades like plumbing, electrical, hvac.' };
}

const SAMPLE = {
  vendors: [
    { id: 'V1', name: 'Fernhill Plumbing', trades: ['plumbing'], emergency: true, resp: 1, ontime: 92 },
    { id: 'V2', name: 'Tidewater Mechanical', trades: ['plumbing', 'hvac'], emergency: false, resp: 6, ontime: 88 },
    { id: 'V3', name: 'Marlow Electric', trades: ['electrical'], emergency: true, resp: 2, ontime: 90 },
    { id: 'V4', name: 'Oakmoor Heating and Air', trades: ['hvac'], emergency: true, resp: 3, ontime: 74 },
    { id: 'V5', name: 'Kestrel Appliance Repair', trades: ['appliance'], emergency: false, resp: 8, ontime: 95 },
    { id: 'V6', name: 'Anchor Lock and Key', trades: ['locks'], emergency: true, resp: 1, ontime: 97 },
    { id: 'V7', name: 'Greenline Pest', trades: ['pest'], emergency: false, resp: 24, ontime: 91 },
    { id: 'V8', name: 'Northbank Handyman', trades: ['general', 'roofing'], emergency: false, resp: 12, ontime: 86 },
  ],
  open: [
    { id: 'WO-2291', unit: '3B', trade: 'appliance', summary: 'Refrigerator not cooling', status: 'Dispatched', opened: '2026-12-10' },
    { id: 'WO-2288', unit: '5A', trade: 'hvac', summary: 'AC blowing warm air', status: 'Scheduled', opened: '2026-12-09' },
    { id: 'WO-2279', unit: '4D', trade: 'electrical', summary: 'Hallway light out', status: 'New', opened: '2026-12-04', area: 'common' },
    { id: 'WO-2301', unit: '2C', trade: 'plumbing', summary: 'Kitchen faucet drip', status: 'New', opened: '2026-12-11' },
  ],
  history: [
    { unit: '5A', trade: 'hvac', summary: 'AC reset by technician', date: '2026-11-18' },
    { unit: '5A', trade: 'hvac', summary: 'Thermostat replaced', date: '2026-11-02' },
    { unit: '3B', trade: 'appliance', summary: 'Door seal replaced', date: '2026-09-20' },
    { unit: '2C', trade: 'plumbing', summary: 'Faucet cartridge replaced', date: '2026-10-05' },
  ],
  inbox: [
    { id: 'M1', from: 'Dana R.', unit: '4A', time: '6:42 pm', text: 'Hi, there is water coming through my bathroom ceiling from the unit above and it is dripping right onto the light fixture. Unit 4A. Please help.' },
    { id: 'M2', from: 'Marcus T.', unit: '2C', time: '5:15 pm', text: 'Hey, my kitchen faucet in unit 2C drips all the time now. Not a rush, any day this week is fine. I am at work most days so you can come in.' },
    { id: 'M3', from: 'Priya N.', unit: '1B', time: '5:02 pm', text: 'I smell gas near my stove, unit 1B. It started about ten minutes ago.' },
    { id: 'M4', from: 'Lena W.', unit: '5A', time: '4:48 pm', text: 'My AC is not working again, third time this month. Unit 5A. It is 91 degrees in here. I have a baby and a cat, so please call before you come.' },
    { id: 'M5', from: 'Omar S.', unit: '3B', time: '3:30 pm', text: 'The fridge in 3B stopped cooling overnight and the food is spoiling. Can someone come today?' },
    { id: 'M6', from: 'Jo K.', unit: '', time: '2:10 pm', text: 'Hi, is it okay if I pay rent three days late this month? Thanks.' },
    { id: 'M7', from: 'Sam A.', unit: '4D', time: '1:05 pm', text: 'The light in the hallway outside 4D has been out for about a week.' },
    { id: 'M8', from: 'Ines B.', unit: '1A', time: '12:20 pm', text: 'I locked myself out of unit 1A and my keys are inside. I am standing outside the building.' },
  ],
};

module.exports = { TRADES, URGENCY, LABEL, TARGET, triage, finalize, pickVendors, parseVendors, ruleSummary, SAMPLE, clean,
  prepare(body) {
    const message = clean(body && body.message); if (!message) return { error: 'Paste a resident message first.' };
    if (message.length > 3000) return { error: 'That message is longer than 3,000 characters.' };
    let data = SAMPLE; if (body.vendorsCsv) { const v = parseVendors(body.vendorsCsv); if (v.error) return { error: v.error }; data = Object.assign({}, SAMPLE, { vendors: v.vendors }); }
    return { ctx: { message, data, rules: triage(message, data) } };
  } };
