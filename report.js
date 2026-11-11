(function (root) {
  const workspace = typeof module !== 'undefined' && module.exports ? require('./workspace.js') : root.AuditWorkspace;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const evidence = (items, label) => `<div><h4>${escape(label)}</h4>${items.length ? items.map(r => `<p><b>Data record ${r.record}</b> · ${escape(r.title)}<br>SKU: ${escape(r.sku || '(blank)')} · Price: ${escape(r.price || '(blank)')} · Sale price: ${escape(r.sale || '(blank)')}<br>Published: ${escape(r.published || '(blank)')} · Status: ${escape(r.status || '(blank)')}${r.handle ? '<br>Handle: '+escape(r.handle) : ''}</p>`).join('') : '<p>No matching record.</p>'}</div>`;
  function recheckSection(a) {
    const r = a.recheck;
    if (!r) return '';
    const prior = (items, label) => items.length ? `<details open><summary>${label} (${items.length})</summary>${items.map(f => `<article><h4>${escape(f.title)} — ${escape(f.sku || '(no SKU)')}</h4><p>${escape(f.reason)}</p><p>Previous review: ${escape(f.disposition)}${f.note ? ' · '+escape(f.note) : ''}</p><div class="evidence">${evidence(f.source, 'Previous original evidence')}${evidence(f.target, 'Previous destination evidence')}</div></article>`).join('')}</details>` : '';
    return `<section><h2>Changes since the previous audit</h2><p class="muted">Compared with ${escape(r.previousTargetName)} · ${escape(r.previousCreated)}</p><p><b>${r.cleared.length} cleared by checks</b> · ${r.unverified.length} no longer flagged, fix unverified · ${r.new} new · ${r.changed} need fresh review · ${r.unchanged} unchanged.</p><p>${r.carried} review decisions or notes carried forward on unchanged evidence.${r.compatible ? '' : ' Source context or settings changed; previous review decisions were not carried forward.'} A cleared export check does not establish live-store readiness.</p>${prior(r.cleared, 'View cleared findings')}${prior(r.unverified, 'View findings that could not be verified')}</section>`;
  }
  function prioritize(findings) {
    const rank = f => f.code === 'price-change' ? 0 : f.kind === 'difference' ? 1 : f.code === 'source-only' ? 2 : 3;
    return [...findings].sort((a,b) => rank(a) - rank(b));
  }
  function explain(f) {
    const s = f.source[0], t = f.target[0], item = s || t;
    const name = [item?.title, f.sku].filter(Boolean).join(' · ') || 'Record ' + item?.record;
    const details = {
      'price-change': 'Original price ' + s?.price + ' → new price ' + t?.price,
      'publication-change': 'Originally published → ' + (t?.status || t?.published || 'hidden'),
      'publication-unknown': 'Originally published. New store visibility is unclear.',
      'source-only': 'Present in the original file only. Search the new catalog by name in case the SKU changed.',
      'target-only': 'Present in the new file only. Confirm this addition was planned.',
      'sale-price': 'Original price ' + (s?.price || 'unknown') + (s?.sale ? ' (sale ' + s.sale + ')' : '') +
        ' → new price ' + (t?.price || 'unknown') + (t?.sale ? ' (sale ' + t.sale + ')' : ''),
      'duplicate-sku': f.source.length + ' original rows and ' + f.target.length + ' destination rows use this SKU. Check which rows belong together.',
      'blank-sku': 'Add a SKU to ' + (s ? 'original' : 'destination') + ' record ' + item?.record + ' so it can be matched.',
      'invalid-price': 'Original price ' + (s?.price || '(empty)') + ' → new price ' + (t?.price || '(empty)')
    };
    return name + ' — ' + (details[f.code] || f.message);
  }
  function summary(a) {
    const open = prioritize(a.findings.filter(f => f.disposition !== 'expected'));
    const changes = open.filter(f => f.kind === 'difference').length;
    const counts = a.matched + ' unique SKUs matched across ' + a.source.items.length + ' original and ' + a.target.items.length + ' destination records in scope.';
    if (!open.length) return counts + ' No open issues in the checks performed.';
    return counts + ' ' + changes + ' confirmed ' + (changes === 1 ? 'change' : 'changes') +
      ' and ' + (open.length - changes) + ' findings to verify. Start here: ' + explain(open[0]) + '.';
  }
  function report(a) {
    const open = a.findings.filter(f => f.disposition !== 'expected');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${a.demo ? 'Sample ' : ''}Migration audit report</title><style>body{font:15px/1.6 system-ui,sans-serif;color:#243a34;background:#f7f8f5;max-width:960px;margin:40px auto;padding:0 24px}h1{font-family:Georgia,serif;font-size:42px;font-weight:400;letter-spacing:-1px}header{border-top:6px solid #24584a!important}summary{cursor:pointer;font-weight:600}h2{font-size:20px}h4{margin-bottom:6px}header,article,section{background:white;border:1px solid #dce3de;border-radius:12px;padding:24px;margin:16px 0}small,.muted{color:#5d7168}.evidence{display:grid;grid-template-columns:1fr 1fr;gap:24px}article{break-inside:avoid}.tag{font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#886332}p{overflow-wrap:anywhere}@media(max-width:600px){.evidence{grid-template-columns:1fr}}@media print{body{background:white;margin:0;padding:0}header,article,section{border-radius:0}}</style></head><body><header><span class="tag">${a.demo ? 'DEMONSTRATION · SYNTHETIC DATA' : 'EXPORT COMPARISON · PROTOTYPE'}</span><h1>${escape(a.projectName || 'Migration audit report')}</h1><p>${escape(a.sourceName)} → ${escape(a.targetName)}</p><small>Generated ${escape(a.created)} · Engine ${escape(a.version)}</small></header><section><h2>What to do first</h2><p>${escape(summary(a))}</p></section><section><h2>Coverage</h2><p>${a.source.items.length} source records in scope · ${a.target.items.length} destination records in scope · ${a.matched} unique SKU pairs matched.</p><p>${a.priceChecked} price comparisons · ${a.publicationChecked} publication assessments · ${open.length} open findings · ${a.findings.length - open.length} expected changes.</p><p>Exact, case-sensitive SKU matching; outer whitespace trimmed. ${a.sameBasis ? 'Reviewer confirmed the same currency and pricing basis. Regular prices compared where both values are usable. Promotional prices require review.' : 'Price comparison was disabled: same currency and pricing basis were not confirmed.'}</p><p><b>Not checked:</b> live pages, redirects, checkout, images, inventory, customer/order data, tax calculations, market pricing, variant option equivalence and intentional SKU renaming. A comparison is not a launch certification. Export completeness and snapshot timing must be checked by the reviewer.</p></section>${'<section><h2>Coverage notes</h2>'+((workspace || root.AuditWorkspace).warnings(a).map(w=>'<p>'+escape(w)+'</p>').join('') || '<p>No additional coverage warnings. The scope limits above still apply.</p>')+'</section>'}${recheckSection(a)}${a.findings.length ? prioritize(a.findings).map(f => `<article><span class="tag">${escape(f.kind === 'difference' ? 'Observed difference' : 'Needs review')} · ${f.disposition === 'expected' ? 'Expected change' : 'Open'}</span><h2>${escape(f.title)}${f.sku ? ' — '+escape(f.sku) : ''}</h2><p><b>${escape(explain(f))}</b></p><p>${escape(f.message)}</p>${f.previousReview ? `<p><b>Review reopened:</b> evidence or context changed. Previous status: ${escape(f.previousReview.disposition)}. Previous note: ${escape(f.previousReview.note || '(none)')}</p>` : ''}${f.note ? '<p><b>Reviewer note:</b> '+escape(f.note)+'</p>' : ''}<div class="evidence">${evidence(f.source, 'Original · '+a.source.platform)}${evidence(f.target, 'Destination · '+a.target.platform)}</div></article>`).join('') : '<section><h2>No findings in the checks performed</h2><p>Review the coverage and skipped records before drawing conclusions.</p></section>'}<section><h2>Skipped records</h2>${['source','target'].map(s => `<h4>${s === 'source' ? 'Original export' : 'Destination export'}</h4>${a[s].skipped.length ? '<ul>'+a[s].skipped.map(r => `<li>Data record ${r.record}: ${escape(r.reason)}</li>`).join('')+'</ul>' : '<p>None.</p>'}`).join('')}<p class="muted">Data record numbers exclude the header and blank records; a quoted field may span multiple physical lines. Evidence contains the normalized values used by the comparison. Keep the original exports with this report.</p></section></body></html>`;
  }
  const api = { escape, evidence, recheckSection, prioritize, explain, summary, report };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AuditReport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
