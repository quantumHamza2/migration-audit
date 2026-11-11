const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCSV, decimal, normalize, audit } = require('./core.js');
const { report } = require('./report.js');
const demo = require('./demo.js');
const woo = rows => 'Type,SKU,Name,Published,Regular price,Sale price\n' + rows;
const shop = rows => 'Handle,Title,Published,Variant SKU,Variant Price,Status,Option1 value,Image Src\n' + rows;
test('CSV handles BOM, CRLF, escaped quotes, commas and multiline fields', () => {
  const csv = '\uFEFFSKU,Name\r\n001,"Hello, ""world""\nagain"\r\n';
  assert.equal(parseCSV(csv).records[0].data.Name, 'Hello, "world"\nagain');
  assert.equal(parseCSV(csv).records[0].data.SKU, '001');
});
test('rejects malformed, empty, duplicate-header and uneven CSV', () => {
  for (const csv of ['', 'a,a\nx,y', 'a,b\nx', 'a,b\n"x,y', 'a,b\n"x"q,y', 'a,b\n']) assert.throws(() => parseCSV(csv));
});
test('validates schema, aliases and ambiguous header formats', () => {
  assert.throws(() => normalize('SKU,Name\n1,X', 'source'), /Missing required/);
  const modern = demo.target.replace('Handle,Title,Published,Variant SKU,Variant Price', 'URL handle,Title,Published on online store,SKU,Price').replace('Image Src', 'Product image URL');
  assert.equal(audit(demo.source, modern, {sameBasis:true}).matched, 6);
  assert.throws(() => normalize('Handle,URL handle,Title,SKU,Price\na,a,X,x,1', 'target'), /Both/);
});
test('demo produces known findings and excludes parent and image-only rows', () => {
  const a = audit(demo.source, demo.target, {sameBasis:true});
  assert.equal(a.source.items.length, 9);
  assert.equal(a.target.items.length, 8);
  assert.equal(a.matched, 6);
  assert.equal(a.priceChecked, 5);
  assert.equal(a.publicationChecked, 6);
  assert.deepEqual(a.findings.map(f => f.code).sort(), ['blank-sku','duplicate-sku','source-only','price-change','publication-change','sale-price'].sort());
  assert.equal(a.findings.filter(f => f.kind === 'difference').length, 2);
  assert.equal(a.source.skipped.length, 1); assert.equal(a.target.skipped.length, 1);
});
test('prices require explicit same-basis confirmation', () => {
  assert.equal(audit(demo.source, demo.target).priceChecked, 0);
  assert.equal(audit(demo.source, demo.target).findings.some(f => f.code === 'price-change'), false);
});
test('decimal comparisons preserve precision, zero and reject locale ambiguity', () => {
  assert.equal(decimal('0018.000'), '18'); assert.equal(decimal('0.00'), '0');
  for (const v of ['', '1,99', '$20', '-1', '1e3', 'NaN']) assert.equal(decimal(v), null);
  const a = audit(woo('simple,X,X,1,9007199254740993.01,'), shop('x,X,true,X,9007199254740993.02,active,Default Title,'), {sameBasis:true});
  assert.equal(a.findings[0].code, 'price-change');
});
test('duplicate SKUs block field comparisons and keep every evidence record', () => {
  const a = audit(woo('simple,X,One,1,1,\nsimple,X,Two,1,2,'), shop('x,X,true,X,3,active,Default Title,'), {sameBasis:true});
  assert.equal(a.matched, 0); assert.equal(a.findings.length, 1); assert.equal(a.findings[0].source.length, 2);
});
test('SKUs stay case-sensitive; leading zeros do not disappear', () => {
  const a = audit(woo('simple,001,X,1,1,\nsimple,ABC,Y,1,1,'), shop('x,X,true,1,1,active,Default Title,\ny,Y,true,abc,1,active,Default Title,'));
  assert.equal(a.matched, 0); assert.equal(a.findings.length, 4);
});
test('publication is inherited by handle and inconsistent metadata blocks audit', () => {
  const t = shop('x,X,false,X1,1,draft,S,\nx,,,X2,1,,M,');
  const a = audit(woo('variation,X1,X S,1,1,\nvariation,X2,X M,1,1,'), t);
  assert.equal(a.findings.filter(f => f.code === 'publication-change').length, 2);
  assert.throws(() => normalize(shop('x,X,true,X1,1,active,S,\nx,,false,X2,1,,M,'), 'target'), /Conflicting/);
});
test('absent publication and invalid prices yield review, not passing checks', () => {
  const a = audit(woo('simple,X,X,1,abc,'), 'Handle,Title,Variant SKU,Variant Price\nx,X,X,', {sameBasis:true});
  assert.equal(a.priceChecked, 0); assert.equal(a.publicationChecked, 0);
  assert.deepEqual(a.findings.map(f => f.code), ['invalid-price','publication-unknown']);
});
test('unchanged zero prices pass and all-unmatched exports do not claim matching', () => {
  const a = audit(woo('simple,X,X,1,0,'), shop('x,X,true,X,0.00,active,Default Title,'), {sameBasis:true});
  assert.equal(a.findings.length, 0); assert.equal(a.priceChecked, 1);
  const b = audit(woo('simple,Y,Y,1,0,'), shop('x,X,true,X,0.00,active,Default Title,'));
  assert.equal(b.matched, 0); assert.deepEqual(b.findings.map(f => f.code), ['source-only','target-only']);
});
test('reports escape untrusted fields and preserve expected-change notes', () => {
  const a = audit(woo('simple,X,<script>alert(1)</script>,1,1,'), shop('x,X,true,X,2,active,Default Title,'), {sameBasis:true});
  a.findings[0].disposition = 'expected'; a.findings[0].note = '<img src=x onerror=alert(1)>';
  const html = report(a);
  assert.ok(!html.includes('<script>')); assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;script&gt;')); assert.ok(html.includes('Expected change')); assert.ok(html.includes('0 open findings'));
});
test('record limits are enforced', () => { assert.throws(() => parseCSV('a\n' + Array(5001).fill('x').join('\n')), /5,000/); });
test('unrecognized headers cannot substitute for missing optional columns', () => {
  const t = 'Handle,Title,Variant SKU,Variant Price,undefined,null\nx,X,X,1,true,active';
  const a = audit(woo('simple,X,X,1,1,'), t, {sameBasis:true});
  assert.equal(a.publicationChecked, 0);
  assert.equal(a.findings[0].code, 'publication-unknown');
});
