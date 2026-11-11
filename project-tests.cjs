const { test } = require('node:test');
const assert = require('node:assert/strict');
const { audit } = require('./core.js');
const P = require('./project.js');
const D = require('./demo.js');
const { report } = require('./report.js');
const inputs = target => ({ source: { name: 'woo.csv', text: D.source }, target: { name: 'shop.csv', text: target } });
const run = (target = D.target, options = {}) => audit(D.source, target, { sameBasis: true, demo: true, sourceName: 'woo.csv', targetName: 'shop.csv', ...options });
const price = a => a.findings.find(f => f.code === 'price-change');
const reviewed = () => { const a = run(); price(a).note = 'Approved price change'; price(a).disposition = 'expected'; return a; };

test('project round trip restores raw exports, timestamp and reviews', () => {
  const a = reviewed(), saved = P.writeProject('Customer audit', inputs(D.target), a);
  const restored = P.readProject(saved);
  assert.equal(restored.name, 'Customer audit');
  assert.deepEqual(restored.inputs, inputs(D.target));
  assert.equal(restored.audit.created, a.created);
  assert.equal(price(restored.audit).disposition, 'expected');
  assert.equal(price(restored.audit).note, 'Approved price change');
});
test('unchanged evidence retains review despite record reordering', () => {
  const lines = D.target.split('\n');
  const next = P.recheck(reviewed(), run([lines[0], ...lines.slice(1).reverse()].join('\n')));
  assert.equal(price(next).disposition, 'expected');
  assert.equal(price(next).recheckState, 'unchanged');
});
test('changed price reopens review and retains earlier note as context', () => {
  const next = P.recheck(reviewed(), run(D.target.replace('TOTE-01,240,', 'TOTE-01,250,')));
  assert.equal(price(next).disposition, 'open');
  assert.equal(price(next).note, '');
  assert.equal(price(next).previousReview.note, 'Approved price change');
});
test('demo corrections verify two fixes', () => {
  const next = P.recheck(run(), run(D.fixedTarget));
  assert.equal(next.recheck.cleared.length, 2);
  assert.equal(next.findings.length, 4);
  assert.equal(next.recheck.unverified.length, 0);
});
test('disabled price check cannot verify a price fix', () => {
  const next = P.recheck(reviewed(), run(D.fixedTarget, { sameBasis: false }));
  assert.ok(next.recheck.unverified.some(f => f.code === 'price-change'));
  assert.ok(!next.recheck.cleared.some(f => f.code === 'price-change'));
});
test('removed destination record cannot verify a price fix', () => {
  const next = P.recheck(run(), run(D.target.split('\n').filter(x => !x.includes('TOTE-01')).join('\n')));
  assert.ok(next.recheck.unverified.some(f => f.code === 'price-change'));
  assert.ok(next.findings.some(f => f.code === 'source-only' && f.sku === 'TOTE-01'));
});
test('blank SKU review is never automatically carried', () => {
  const old = run(), f = old.findings.find(f => !f.sku);
  f.disposition = 'expected'; f.note = 'Reviewed manually';
  const next = P.recheck(old, run());
  assert.equal(next.findings.find(f => !f.sku).disposition, 'open');
});
test('recheck project round trip preserves baseline and summary', () => {
  const old = reviewed(), next = P.recheck(old, run(D.fixedTarget));
  const restored = P.readProject(P.writeProject('Recheck', inputs(D.fixedTarget), next, P.snapshot(inputs(D.target), old)));
  assert.deepEqual(restored.audit.recheck, next.recheck);
  assert.equal(restored.previous.target.text, D.target);
});
test('saved derived results are ignored; raw exports are recomputed', () => {
  const p = JSON.parse(P.writeProject('Audit', inputs(D.target), run()));
  p.current.findings = []; p.current.matched = 999;
  assert.equal(P.readProject(JSON.stringify(p)).audit.findings.length, 6);
});
test('malformed, incompatible and tampered projects are rejected', () => {
  assert.throws(() => P.readProject('not json'), /JSON/);
  const saved = P.writeProject('Audit', inputs(D.target), run());
  for (const mutate of [p => p.engineVersion = '0.1.0', p => p.current.reviews.pop(), p => p.current.reviews[0].key = 'fake', p => p.current.reviews[0].disposition = 'expected', p => p.current.source.text = 'bad headers']) {
    const p = JSON.parse(saved); mutate(p); assert.throws(() => P.readProject(JSON.stringify(p)));
  }
});
test('project names and previous notes are escaped in reports', () => {
  const old = reviewed(); price(old).note = '<script>alert(1)</script>';
  const next = P.recheck(old, run(D.fixedTarget)); next.projectName = '<img src=x onerror=alert(1)>';
  const html = report(next);
  assert.ok(html.includes('&lt;script&gt;')); assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<script>')); assert.ok(!html.includes('<img'));
});
