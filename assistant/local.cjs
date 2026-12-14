'use strict';
// Offline assistant: answers common questions from the audit without any AI call.
// Used when no Claude key is configured, the merchant hasn't opted in, or the AI call fails.
const Catalog = require('./catalog.cjs');

const has = (q, re) => re.test(q);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function followUps(ctx, asked = '') {
  const seen = new Set();
  const out = [];
  const a = String(asked).toLowerCase();
  const add = s => {
    const l = s.toLowerCase();
    const about = l.startsWith('tell me about ') ? l.slice(14) : null;
    if (s && !seen.has(s) && l !== a && !(about && a.includes(about))) { seen.add(s); out.push(s); }
  };
  for (const top of Catalog.bySeverity(ctx.issues).slice(0, 2)) add(`Tell me about ${top.product}`);
  if (ctx.issues.some(i => i.code === 'price-change')) add('Fix the prices for me');
  if (ctx.issues.some(i => i.code === 'source-only')) add('Which products are missing?');
  if (ctx.issues.some(i => i.code === 'publication-change')) add('What got hidden?');
  add('Is this safe to launch?');
  return out.slice(0, 3);
}

function reply(ctx, text, cards = [], extra = {}) {
  return {mode: 'local', text, cards, actions: extra.actions || [], products: extra.products || [], followUps: followUps(ctx, extra.asked)};
}

function priceAction(ctx) {
  const n = ctx.issues.filter(i => i.code === 'price-change').length;
  return n ? [{type: 'price-draft', label: `Create corrected Shopify CSV (${plural(n, 'price')})`}] : [];
}

function launchVerdict(ctx) {
  const o = Catalog.overview(ctx);
  const blockers = ctx.issues.filter(i => i.severity <= 2);
  if (!ctx.issues.length) return reply(ctx, `**No issues found** in the ${o.matchedBySku} products this audit could compare. This audit only covers the product catalog: also test checkout, redirects and images before launch.`);
  const lines = [blockers.length ? `**Not yet.** ${plural(blockers.length, 'issue')} would affect what customers see or pay:` : `**Close.** Nothing here changes what customers pay or can buy, but ${plural(ctx.issues.length, 'item')} still need a decision.`];
  const byType = {};
  for (const i of blockers) byType[i.type] = (byType[i.type] || 0) + 1;
  for (const [t, n] of Object.entries(byType)) lines.push(`- ${t}: ${n}`);
  if (blockers.length) lines.push('', 'Fix these first, then upload a new export with **Recheck updated destination CSV** to confirm they cleared.');
  return reply(ctx, lines.join('\n'), Catalog.bySeverity(blockers).slice(0, 6), {actions: priceAction(ctx)});
}

function answer(ctx, question) {
  const r = route(ctx, question);
  r.followUps = followUps(ctx, question);
  return r;
}

function route(ctx, question) {
  const q = String(question).toLowerCase();
  const issuesOf = code => Catalog.bySeverity(ctx.issues.filter(i => i.code === code));

  if (has(q, /\b(fix|correct|restore|repair|prepare|generate)\b/) && has(q, /pric/)) {
    const n = ctx.issues.filter(i => i.code === 'price-change').length;
    if (!n) return reply(ctx, 'There are no price differences to correct in this migration.');
    return reply(ctx, `I can create a corrected copy of your new-store CSV that puts the original price back on **${plural(n, 'product')}**. Everything else in the file stays exactly as it is, and I re-run the audit on the corrected file before giving it to you.`, issuesOf('price-change'), {actions: priceAction(ctx)});
  }
  if (has(q, /\b(launch|go live|go-live|ready|safe|ship)\b/)) return launchVerdict(ctx);
  if (has(q, /renam|different sku|changed sku|sku change/)) return renames(ctx);

  // A specific product beats a category: "why is the canvas tote free?" is about the tote.
  const hits = Catalog.search(ctx, question, 25);
  const strong = hits.filter(p => p.issues.length);
  const categoryAsked = has(q, /missing|absent|not (there|imported)|hidden|visib|draft|publish|duplicate|blank|no sku|sale|discount|all price|which price|price (issue|change|problem)s?\b|prices\b/);
  if (hits.length && !categoryAsked) return productAnswer(ctx, question, hits);

  if (has(q, /missing|absent|not (there|imported)|didn.?t (make|come)|lost/)) {
    const list = issuesOf('source-only');
    if (!list.length) return reply(ctx, 'Every old-store product with a SKU was found in the new store.');
    const r = renames(ctx);
    const likely = Catalog.possibleRenames(ctx).filter(x => x.likelyMatch).length;
    return reply(ctx, `**${plural(list.length, 'product')}** from your old store aren't in the new store export.${likely ? ` ${likely} of them may have been imported under a different SKU (see below).` : ' None of them look like they were imported under a different SKU, so they most likely need importing.'}`, list, {products: r.products});
  }
  if (has(q, /hidden|visib|draft|publish|can.?t see|unpublish/)) {
    const list = issuesOf('publication-change');
    return list.length ? reply(ctx, `**${plural(list.length, 'product')}** were published in the old store but are hidden in the new one, so customers can't buy them.`, list)
      : reply(ctx, 'No products were hidden by the migration.');
  }
  if (has(q, /duplicate|twice|same sku/)) {
    const list = issuesOf('duplicate-sku');
    return reply(ctx, list.length ? `**${plural(list.length, 'SKU')}** appear more than once, so those products couldn't be checked.` : 'No duplicate SKUs found.', list);
  }
  if (has(q, /blank|no sku|without (a )?sku|empty sku/)) {
    const list = issuesOf('blank-sku');
    return reply(ctx, list.length ? `**${plural(list.length, 'product')}** have no SKU, so they couldn't be matched automatically.` : 'Every product has a SKU.', list);
  }
  if (has(q, /sale|discount|promo/)) {
    const list = issuesOf('sale-price');
    return reply(ctx, list.length ? `**${plural(list.length, 'product')}** were on sale in the old store. I don't change these automatically because it depends on whether the sale should continue.` : 'No products were on sale in the old store.', list);
  }
  if (has(q, /pric|cost|expensive|cheap|free|\$|₹|£|€/)) {
    const list = issuesOf('price-change');
    if (!list.length) return reply(ctx, `All ${ctx.audit.priceChecked} compared prices match.`);
    return reply(ctx, `**${plural(list.length, 'price')}** changed during the migration. The biggest risks are prices that went to 0 or jumped 10×.`, list, {actions: priceAction(ctx)});
  }
  if (hits.length) return productAnswer(ctx, question, hits);
  return summary(ctx, has(q, /first|attention|next|summary|overview|status|how did|going|help|start|what/) ? '' : 'I couldn\'t match that to a product or issue type, so here is the overall picture.');
}

function productAnswer(ctx, question, hits) {
  const withIssues = hits.filter(p => p.issues.length);
  const fine = hits.length - withIssues.length;
  const families = [...new Set(hits.map(p => (p.name || '').split(' / ')[0]).filter(Boolean))];
  const group = families.length === 1 ? `"${families[0]}"` : `your search`;
  const label = hits.length === 1 ? `**${hits[0].name || hits[0].sku}**` : `**${plural(hits.length, 'product')}** match ${group}`;
  if (!withIssues.length) {
    const p = hits[0];
    const priced = hits.length === 1 && p.oldStore && p.newStore ? ` Price is ${p.newStore.price} in both stores and it's ${p.newStore.status || p.newStore.published || 'listed'} in the new store.` : '';
    return reply(ctx, `${label}: **no issues found**.${priced}`, [], {products: hits.slice(0, 5)});
  }
  const cards = Catalog.bySeverity(withIssues.flatMap(p => p.issues));
  const head = hits.length === 1 ? `${label} has ${plural(cards.length, 'issue')}.` : `${label}. ${plural(withIssues.length, 'has an issue', 'have issues')}${fine ? `; the other ${fine} look fine` : ''}.`;
  return reply(ctx, head, cards, {actions: cards.some(c => c.code === 'price-change') ? priceAction(ctx) : []});
}

function renames(ctx) {
  const list = Catalog.possibleRenames(ctx);
  if (!list.length) return reply(ctx, 'No products are missing by SKU, so there is nothing that looks renamed.');
  const found = list.filter(x => x.likelyMatch);
  const text = found.length ? `${plural(found.length, 'missing product')} may exist in the new store under a different SKU:\n` + found.map(x => `- **${x.missing.product}** (${x.missing.sku}) looks like **${x.likelyMatch.name}** (${x.likelyMatch.sku || 'no SKU'}), ${x.likelyMatch.similarity} name match`).join('\n')
    : `None of the ${plural(list.length, 'missing product')} have a similarly named product in the new store, so they were most likely not imported.`;
  return reply(ctx, text, [], {products: found.map(x => x.likelyMatch)});
}

function summary(ctx, lead = '') {
  const o = Catalog.overview(ctx);
  if (!o.openIssues) return reply(ctx, `${lead ? lead + '\n\n' : ''}**${o.matchedBySku} products matched and no issues found.**`);
  const lines = [lead, `**${o.matchedBySku} of ${o.oldStoreProducts} products matched** between the stores. **${plural(o.openIssues, 'issue')}** to look at:`]
    .filter(Boolean);
  for (const [t, n] of Object.entries(o.issuesByType).sort((a, b) => b[1] - a[1])) lines.push(`- ${t}: ${n}`);
  const top = o.mostUrgent[0];
  lines.push('', `Start with **${top.product}**: ${top.detail}`);
  return reply(ctx, lines.join('\n'), o.mostUrgent.slice(0, 4), {actions: priceAction(ctx)});
}

function suggestions(ctx) {
  return followUps(ctx);
}

module.exports = {answer, summary, suggestions, followUps};
