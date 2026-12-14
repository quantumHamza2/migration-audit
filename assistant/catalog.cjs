'use strict';
// Read-only views over one saved audit. Both the Claude assistant (as tools)
// and the offline assistant use these, so answers stay grounded in the same data.
const Project = require('../project.js');
const Report = require('../report.js');

const LABELS = {
  'price-change': 'Price changed',
  'invalid-price': 'Price missing or unreadable',
  'sale-price': 'Sale price needs a decision',
  'publication-change': 'Hidden after migration',
  'publication-unknown': 'Visibility unclear',
  'source-only': 'Missing from new store',
  'target-only': 'New in the new store',
  'duplicate-sku': 'Duplicate SKU',
  'blank-sku': 'No SKU'
};
const FIXES = {
  'price-change': 'Set the new store price back to the original, unless the change was planned.',
  'invalid-price': 'Enter a valid price in the new store before launch.',
  'sale-price': 'Decide whether the sale should continue in the new store, then set the price or sale price to match.',
  'publication-change': 'Publish it in the new store\'s sales channel if it should be for sale at launch.',
  'publication-unknown': 'Check in the new store admin whether this product is visible.',
  'source-only': 'Import it into the new store, or search the new store by name in case its SKU was changed.',
  'target-only': 'Confirm this product was meant to be added.',
  'duplicate-sku': 'Give each product its own SKU, or remove the extra copy.',
  'blank-sku': 'Add a SKU so it can be checked automatically, or check it by hand.'
};
// Ordered by how much a merchant loses if it ships unnoticed.
const SEVERITY = {'price-change': 1, 'invalid-price': 1, 'source-only': 2, 'publication-change': 2, 'duplicate-sku': 3, 'sale-price': 3, 'publication-unknown': 4, 'blank-sku': 4, 'target-only': 5};

const norm = s => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const tokens = s => norm(s).split(/[^a-z0-9]+/).filter(t => t.length > 1 || /\d/.test(t));
const STOP = new Set(['the','and','for','what','whats','why','how','did','does','is','are','was','were','of','to','in','on','my','me','a','an','it','its','this','that','about','show','tell','with','price','prices','product','products','item','items','sku','skus','happened','happen','change','changed','new','old','store','can','you','please','check','find']);

function number(v) { const n = Number(String(v ?? '').replace(/[^0-9.\-]/g, '')); return String(v ?? '').trim() === '' || Number.isNaN(n) ? null : n; }

function load(projectText) {
  const {audit, inputs, name} = Project.readProject(projectText);
  return {...fromAudit(audit), inputs, name};
}

function fromAudit(audit) {
  const open = audit.findings.filter(f => f.disposition !== 'expected');
  const products = new Map();
  const touch = (item, side) => {
    const key = item.sku || `__record_${side}_${item.record}`;
    if (!products.has(key)) products.set(key, {sku: item.sku || '', name: item.title || '', source: null, target: null, issues: []});
    const p = products.get(key);
    if (!p[side]) p[side] = item;
    if (!p.name && item.title) p.name = item.title;
  };
  audit.source.items.forEach(i => touch(i, 'source'));
  audit.target.items.forEach(i => touch(i, 'target'));
  const issues = open.map(f => describe(f));
  for (const issue of issues) {
    const p = products.get(issue.sku) || [...products.values()].find(x => x.name === issue.product);
    if (p) p.issues.push(issue);
  }
  return {audit, open, issues, products: [...products.values()]};
}

function describe(f) {
  const s = f.source[0], t = f.target[0], item = s || t || {};
  const product = item.title || (f.sku ? f.sku : 'Record ' + item.record);
  const was = number(s?.price), now = number(t?.price);
  let detail;
  switch (f.code) {
    case 'price-change': {
      detail = `Price was ${s.price} in the old store and is ${t.price} in the new store.`;
      if (was && now === 0) detail += ' The new store would sell it for free.';
      else if (was && now && Math.abs(now / was - 10) < 0.01) detail += ' That is exactly 10× the original, which usually means a misplaced decimal point.';
      else if (was && now && Math.abs(was / now - 10) < 0.01) detail += ' That is exactly a tenth of the original, which usually means a lost digit.';
      else if (was && now) detail += ` That is ${now > was ? 'up' : 'down'} ${Math.abs(Math.round((now - was) / was * 100))}%.`;
      break;
    }
    case 'publication-change': detail = `Published in the old store, but ${t?.status ? 'set to "' + t.status + '"' : 'not published'} in the new store, so customers can't see it.`; break;
    case 'source-only': detail = 'In the old store export, but no product with this SKU is in the new store export.'; break;
    case 'target-only': detail = 'In the new store export only. It had no match in the old store.'; break;
    case 'duplicate-sku': detail = `${f.source.length} old-store and ${f.target.length} new-store rows share this SKU, so they can't be compared reliably.`; break;
    case 'blank-sku': detail = `This ${s ? 'old' : 'new'}-store product has no SKU, so it couldn't be matched.`; break;
    case 'sale-price': detail = `On sale in the old store (regular ${s?.price || '?'}${s?.sale ? ', sale ' + s.sale : ''}); new store price is ${t?.price || '?'}. Needs a decision rather than an automatic fix.`; break;
    default: detail = f.message;
  }
  return {id: f.id, code: f.code, type: LABELS[f.code] || f.title, severity: SEVERITY[f.code] || 5, kind: f.kind,
    product, sku: f.sku || '', was: s?.price ?? null, now: t?.price ?? null,
    oldStatus: s ? (s.published || s.status || '') : null, newStatus: t ? (t.status || t.published || '') : null,
    detail, fix: FIXES[f.code] || 'Review this record.', note: f.note || ''};
}

const bySeverity = list => [...list].sort((a, b) => a.severity - b.severity || a.product.localeCompare(b.product));

function overview(ctx) {
  const a = ctx.audit;
  const counts = {};
  for (const i of ctx.issues) counts[i.type] = (counts[i.type] || 0) + 1;
  const priceDraftable = ctx.issues.filter(i => i.code === 'price-change').length;
  return {
    route: `${a.source.platform} → ${a.target.platform}`, sample: !!a.demo,
    oldStoreProducts: a.source.items.length, newStoreProducts: a.target.items.length, matchedBySku: a.matched,
    pricesCompared: a.priceChecked, visibilityChecked: a.publicationChecked,
    openIssues: ctx.issues.length, issuesByType: counts,
    mostUrgent: bySeverity(ctx.issues).slice(0, 5),
    pricesCanBeAutoFixed: priceDraftable,
    pricesComparedOnSameBasis: !!a.sameBasis,
    notChecked: 'Live storefront, checkout, redirects/SEO, images, inventory, customers and orders are not part of this audit.'
  };
}

function listIssues(ctx, {type, limit = 25, offset = 0} = {}) {
  let list = bySeverity(ctx.issues);
  if (type && type !== 'all') list = list.filter(i => i.code === type);
  return {total: list.length, offset, issues: list.slice(offset, offset + Math.min(limit, 100))};
}

// Scores products against free text: exact SKU wins, then name/SKU token overlap,
// then prefixes, so "canvas tote", "tote", "tote nvy" and "TOTE-NVY-2" all work.
function search(ctx, query, limit = 10) {
  const q = norm(query).trim();
  if (!q) return [];
  // Ignore words that appear in no product ("why", "free", "broken") so they don't dilute the match.
  if (!ctx.vocab) ctx.vocab = new Set(ctx.products.flatMap(p => [...tokens(p.name), ...tokens(p.sku)]));
  const known = w => ctx.vocab.has(w) || (w.length >= 3 && [...ctx.vocab].some(v => v.startsWith(w) || (v.length >= 4 && w.startsWith(v))));
  const words = tokens(query).filter(w => !STOP.has(w) && known(w));
  const scored = [];
  for (const p of ctx.products) {
    const sku = norm(p.sku), name = norm(p.name);
    let score = 0;
    if (sku && (q === sku || q.includes(sku))) score += 100;
    if (name && name.length >= 4 && q.includes(name)) score += 100;
    const hay = new Set([...tokens(p.name), ...tokens(p.sku)]);
    let hits = 0;
    for (const w of words) {
      if (hay.has(w)) hits += 1;
      else if (w.length >= 3 && [...hay].some(h => h.startsWith(w) || (h.length >= 4 && w.startsWith(h)))) hits += 0.6;
    }
    if (words.length) score += 40 * hits / words.length + (hits ? 2 * hits : 0);
    if (name && words.length && words.every(w => name.includes(w))) score += 10;
    if (score >= 25) scored.push({p, score});
  }
  scored.sort((a, b) => b.score - a.score || b.p.issues.length - a.p.issues.length || a.p.name.localeCompare(b.p.name));
  // An exact SKU or full product name means the merchant meant that product, not its neighbours.
  const exact = scored.filter(x => x.score >= 100);
  return (exact.length ? exact : scored).slice(0, limit).map(({p}) => productView(p));
}

function productView(p) {
  const side = x => x && {price: x.price, salePrice: x.sale || '', published: x.published || '', status: x.status || '', handle: x.handle || ''};
  return {sku: p.sku, name: p.name, oldStore: side(p.source), newStore: side(p.target),
    status: p.issues.length ? 'has issues' : (p.source && p.target ? 'matched, no issues found' : 'only in one store'),
    issues: p.issues};
}

function product(ctx, sku) {
  const p = ctx.products.find(x => x.sku && norm(x.sku) === norm(sku));
  return p ? productView(p) : null;
}

// Products missing by SKU often were imported under a different SKU.
// Suggest new-store products with similar names that had no SKU match.
function possibleRenames(ctx) {
  const unmatchedNew = ctx.products.filter(p => p.target && !p.source);
  const out = [];
  for (const issue of ctx.issues.filter(i => i.code === 'source-only')) {
    const want = new Set(tokens(issue.product));
    let best = null;
    for (const p of unmatchedNew) {
      const have = new Set(tokens(p.name));
      const inter = [...want].filter(w => have.has(w)).length;
      const score = inter / Math.max(1, new Set([...want, ...have]).size);
      if (score >= 0.5 && (!best || score > best.score)) best = {score, candidate: productView(p)};
    }
    out.push({missing: issue, likelyMatch: best ? {similarity: Math.round(best.score * 100) + '%', ...best.candidate} : null});
  }
  return out;
}

module.exports = {load, fromAudit, describe, overview, listIssues, search, product, possibleRenames, bySeverity, LABELS, tokens};
