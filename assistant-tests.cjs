'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./core.js');
const P = require('./project.js');
const Catalog = require('./assistant/catalog.cjs');
const Local = require('./assistant/local.cjs');
const Assistant = require('./assistant/index.cjs');
const {ClaudeAssistant, TOOLS} = require('./assistant/claude.cjs');
const {Anthropic} = require('@anthropic-ai/sdk');

// Small catalog with one of each common problem.
const source = `Type,SKU,Name,Published,Regular price,Sale price
simple,TOTE-NVY-2,Canvas tote / NVY / 2,1,25,
simple,TOTE-NVY-1,Canvas tote / NVY / 1,1,24,
simple,TEE-NVY-3,Organic cotton tee / NVY / 3,1,30,
simple,HOOD-SND-2,Fleece hoodie / SND / 2,1,65,
simple,CAP-OLV-1,Twill cap / OLV / 1,1,22,
simple,MUG-BLK-1,Enamel mug / BLK / 1,1,16,`;
const target = `Handle,Title,Published,Variant SKU,Variant Price,Option1 value,Status
canvas-tote-nvy-2,Canvas tote / NVY / 2,true,TOTE-NVY-2,0,Default Title,active
canvas-tote-nvy-1,Canvas tote / NVY / 1,true,TOTE-NVY-1,24,Default Title,active
organic-tee-nvy-3,Organic cotton tee / NVY / 3,true,TEE-NVY-3,300,Default Title,active
fleece-hoodie-snd-2,Fleece hoodie / SND / 2,false,HOOD-SND-2,65,Default Title,draft
twill-cap-olv-1,Twill cap / OLV / 1,true,CAP-OLIVE-1,22,Default Title,active
enamel-mug-blk-1,Enamel mug / BLK / 1,true,MUG-BLK-1,16,Default Title,active`;
const project = P.writeProject('Demo', {source: {name: 'old.csv', text: source}, target: {name: 'new.csv', text: target}}, C.audit(source, target, {sameBasis: true}));
const ctx = () => Catalog.load(project);

test('partial and informal product names find the right product', () => {
  const c = ctx();
  assert.deepEqual(Catalog.search(c, 'What are canvas tote').map(p => p.sku).sort(), ['TOTE-NVY-1', 'TOTE-NVY-2']);
  assert.equal(Catalog.search(c, 'why is the tote free?')[0].sku, 'TOTE-NVY-2', 'products with issues rank first');
  assert.deepEqual(Catalog.search(c, 'TEE-NVY-3').map(p => p.sku), ['TEE-NVY-3'], 'exact SKU returns only that product');
  assert.deepEqual(Catalog.search(c, 'tell me about Canvas tote / NVY / 1').map(p => p.sku), ['TOTE-NVY-1'], 'full name returns only that product');
  assert.equal(Catalog.search(c, 'hood').length, 1, 'prefixes match');
  assert.deepEqual(Catalog.search(c, 'laptop'), []);
});

test('issues are described in merchant language with a fix', () => {
  const c = ctx();
  const free = c.issues.find(i => i.sku === 'TOTE-NVY-2');
  assert.match(free.detail, /would sell it for free/);
  const tenX = c.issues.find(i => i.sku === 'TEE-NVY-3');
  assert.match(tenX.detail, /10× the original/);
  for (const i of c.issues) {
    assert.ok(i.fix.length > 10);
    assert.doesNotMatch(i.detail, /finding-\d|destination records/);
  }
  assert.equal(Catalog.bySeverity(c.issues)[0].code, 'price-change');
});

test('missing products are matched to likely renamed SKUs', () => {
  const [r] = Catalog.possibleRenames(ctx());
  assert.equal(r.missing.sku, 'CAP-OLV-1');
  assert.equal(r.likelyMatch.sku, 'CAP-OLIVE-1');
});

test('offline assistant answers common questions directly', () => {
  const c = ctx();
  const tote = Local.answer(c, 'What are canvas tote');
  assert.match(tote.text, /2 products.*Canvas tote.*1 has an issue/s);
  assert.deepEqual(tote.cards.map(x => x.sku), ['TOTE-NVY-2']);
  assert.equal(tote.actions[0].type, 'price-draft');

  const missing = Local.answer(c, 'Which products are missing?');
  assert.match(missing.text, /1 product.*different SKU/s);
  assert.equal(missing.products[0].sku, 'CAP-OLIVE-1');

  const launch = Local.answer(c, 'Is this safe to launch?');
  assert.match(launch.text, /^\*\*Not yet\.\*\*/);

  const fix = Local.answer(c, 'Fix the prices for me');
  assert.match(fix.text, /2 products/);
  assert.equal(fix.actions.length, 1);

  const hidden = Local.answer(c, 'what got hidden?');
  assert.deepEqual(hidden.cards.map(x => x.sku), ['HOOD-SND-2']);

  const vague = Local.answer(c, 'blah');
  assert.match(vague.text, /couldn't match that/);
  assert.ok(vague.followUps.length > 0 && !vague.followUps.includes('blah'));
});

test('starter prompts use a real product from this catalog', () => {
  const s = Assistant.starter(P.readProject(project).audit);
  assert.match(s.placeholder, /Canvas tote|Organic cotton tee/);
  assert.equal(s.suggestions[0], 'What needs attention first?');
});

test('tool definitions are strict and closed', () => {
  for (const t of TOOLS) {
    assert.equal(t.strict, true);
    assert.equal(t.input_schema.additionalProperties, false);
    assert.deepEqual(t.input_schema.required.sort(), Object.keys(t.input_schema.properties).sort());
  }
});

// Fake Anthropic client: replays scripted responses and records each request.
function fakeClient(script) {
  const requests = [];
  return {requests, beta: {messages: {create: async req => {
    requests.push(JSON.parse(JSON.stringify(req)));
    const next = script.shift();
    if (next instanceof Error) throw next;
    return next;
  }}}};
}
const toolUse = (id, name, input) => ({stop_reason: 'tool_use', content: [{type: 'thinking', thinking: '', signature: 'sig'}, {type: 'tool_use', id, name, input}]});
const final = text => ({stop_reason: 'end_turn', content: [{type: 'text', text}]});

test('Claude answers by calling tools, and evidence cards follow what it mentions', async () => {
  const client = fakeClient([
    toolUse('t1', 'search_products', {query: 'tote'}),
    toolUse('t2', 'prepare_price_corrections', {}),
    final('**Canvas tote / NVY / 2** is listed at **0** in the new store (it was 25). I\'ve prepared a corrected file.')
  ]);
  const claude = new ClaudeAssistant({client});
  const r = await Assistant.ask(project, {question: 'why is the tote free', ai: true, history: [{role: 'user', text: 'hi'}, {role: 'assistant', text: 'Hello'}]}, claude);
  assert.equal(r.mode, 'ai');
  assert.deepEqual(r.cards.map(c => c.sku), ['TOTE-NVY-2']);
  assert.equal(r.actions[0].type, 'price-draft');
  assert.match(r.actions[0].label, /2 prices/);

  const [first, , last] = client.requests;
  assert.equal(first.model, 'claude-opus-5-5');
  assert.equal(first.fallbacks, 'default');
  assert.equal(first.messages.length, 3, 'prior turns are sent');
  assert.equal(first.messages.at(-1).content, 'why is the tote free');
  assert.match(first.system[1].text, /"openIssues":5/);
  const results = last.messages.at(-3).content;
  assert.equal(results[0].type, 'tool_result');
  assert.match(results[0].content, /TOTE-NVY-2/);
  assert.equal(last.messages.at(-2).content[0].type, 'thinking', 'assistant turns are passed back unchanged');
});

test('tool errors are reported back to Claude instead of crashing', async () => {
  const client = fakeClient([toolUse('t1', 'get_product', {sku: 'NOPE'}), final('I could not find that SKU.')]);
  const r = await new ClaudeAssistant({client}).answer(ctx(), project, 'NOPE?', []);
  assert.equal(r.text, 'I could not find that SKU.');
  assert.match(client.requests[1].messages.at(-1).content[0].content, /notFound/);
});

test('Claude failures fall back to the offline answer with a plain notice', async () => {
  const auth = new Anthropic.AuthenticationError(401, {type: 'error', error: {type: 'authentication_error', message: 'bad'}}, 'bad', new Headers());
  const r1 = await Assistant.ask(project, {question: 'What needs attention?', ai: true}, new ClaudeAssistant({client: fakeClient([auth])}), () => {});
  assert.equal(r1.mode, 'local');
  assert.match(r1.notice, /key was rejected/);

  const refused = await Assistant.ask(project, {question: 'hidden?', ai: true}, new ClaudeAssistant({client: fakeClient([{stop_reason: 'refusal', content: []}])}), () => {});
  assert.match(refused.notice, /declined/);

  const off = await Assistant.ask(project, {question: 'hidden?', ai: true}, new ClaudeAssistant({client: null}));
  assert.match(off.notice, /isn't set up/);

  const optedOut = fakeClient([]);
  const local = await Assistant.ask(project, {question: 'hidden?', ai: false}, new ClaudeAssistant({client: optedOut}));
  assert.equal(local.mode, 'local');
  assert.equal(optedOut.requests.length, 0, 'no data leaves the computer without opt-in');
});

test('questions are validated', async () => {
  await assert.rejects(Assistant.ask(project, {question: ''}, null), /Enter a question/);
  await assert.rejects(Assistant.ask(project, {question: 'x'.repeat(601)}, null), /Enter a question/);
  assert.equal(Assistant.cleanHistory([{role: 'system', text: 'x'}, {role: 'user', text: 5}, {role: 'user', text: 'ok'}]).length, 1);
});
