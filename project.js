(function (root) {
  'use strict';
  const engine = typeof module !== 'undefined' && module.exports ? require('./core.js') : root.MigrationAudit;
  const FILE_LIMIT = 10 * 1024 * 1024, PROJECT_LIMIT = 50 * 1024 * 1024;
  const bytes = value => new TextEncoder().encode(value).length;
  const itemKey = item => JSON.stringify([item.side, item.sku, item.title, item.price, item.sale, item.published, item.status, item.handle]);
  const evidenceKey = items => JSON.stringify(items.map(itemKey).sort());
  const identity = f => JSON.stringify([f.code, f.sku, f.sku ? '' : [f.source.map(x => x.record), f.target.map(x => x.record)]]);
  const fingerprint = f => JSON.stringify([identity(f), evidenceKey(f.source), evidenceKey(f.target)]);
  const group = (items, key) => {
    const map = new Map();
    for (const item of items) { const k = key(item); if (!map.has(k)) map.set(k, []); map.get(k).push(item); }
    return map;
  };
  function clearedByChecks(f, next, sourceStable, index) {
    if (!sourceStable || !f.sku) return false;
    const a = index.source.get(f.sku) || [], b = index.target.get(f.sku) || [];
    if (a.length !== 1 || b.length !== 1) return false;
    const s = a[0], t = b[0];
    if (f.code === 'source-only' || f.code === 'duplicate-sku') return true;
    if (['price-change', 'invalid-price'].includes(f.code)) return next.sameBasis && s.sale === '' && t.sale === '' && engine.decimal(s.price) !== null && engine.decimal(s.price) === engine.decimal(t.price);
    if (['publication-change', 'publication-unknown'].includes(f.code)) return engine.visibility(s,next.source.platform) === true && engine.visibility(t,next.target.platform) === true;
    return false;
  }
  function recheck(previous, next) {
    const oldGroups = group(previous.findings, identity), currentGroups = group(next.findings, identity);
    const sourceStable = evidenceKey(previous.source.items) === evidenceKey(next.source.items);
    const compatible = sourceStable && previous.sameBasis === next.sameBasis && previous.version === next.version;
    const summary = { previousCreated: previous.created, previousTargetName: previous.targetName, compatible, new: 0, changed: 0, unchanged: 0, carried: 0, cleared: [], unverified: [] };
    for (const f of next.findings) {
      const candidates = oldGroups.get(identity(f)) || [];
      if (!candidates.length) { f.recheckState = 'new'; summary.new++; continue; }
      const old = candidates[0];
      if (compatible && candidates.length === 1 && currentGroups.get(identity(f)).length === 1 && fingerprint(old) === fingerprint(f) && f.sku) {
        f.disposition = old.disposition; f.note = old.note;
        f.recheckState = 'unchanged'; summary.unchanged++;
        if (old.disposition === 'expected' || old.note) summary.carried++;
      } else {
        f.recheckState = 'changed'; summary.changed++;
        f.previousReview = { disposition: old.disposition, note: old.note };
      }
    }
    const index = { source: group(next.source.items, x => x.sku), target: group(next.target.items, x => x.sku) };
    for (const old of previous.findings) if (!currentGroups.has(identity(old))) {
      // A vanished finding is not proof of a fix: the check might be disabled or the record absent.
      const verified = clearedByChecks(old, next, sourceStable, index);
      summary[verified ? 'cleared' : 'unverified'].push({ ...old, reason: verified ? 'The relevant export check now passes.' : 'No longer flagged, but this recheck cannot verify a fix. The record or check may be absent, or its identity may have changed.' });
    }
    next.recheck = summary;
    return next;
  }
  function snapshot(inputs, audit) {
    return {
      source: { ...inputs.source }, target: { ...inputs.target }, sameBasis: audit.sameBasis, demo: audit.demo, created: audit.created,
      reviews: audit.findings.map(f => ({ key: fingerprint(f), disposition: f.disposition, note: f.note }))
    };
  }
  function validateSnapshot(value) {
    if (!value || typeof value !== 'object' || typeof value.sameBasis !== 'boolean' || typeof value.demo !== 'boolean') throw new Error('Invalid audit snapshot.');
    for (const side of ['source', 'target']) {
      const file = value[side];
      if (!file || typeof file.name !== 'string' || file.name.length > 500 || typeof file.text !== 'string' || bytes(file.text) > FILE_LIMIT) throw new Error('Invalid or oversized export in saved project.');
    }
    if (typeof value.created !== 'string' || !Number.isFinite(Date.parse(value.created))) throw new Error('Invalid audit timestamp.');
    if (!Array.isArray(value.reviews) || value.reviews.length > 25000) throw new Error('Invalid saved review list.');
    const keys = new Set();
    for (const r of value.reviews) {
      if (!r || typeof r.key !== 'string' || !['open', 'expected'].includes(r.disposition) || typeof r.note !== 'string' || r.note.length > 1000 || (r.disposition === 'expected' && !r.note.trim()) || keys.has(r.key)) throw new Error('Invalid or duplicate saved review.');
      keys.add(r.key);
    }
  }
  function restoreSnapshot(value) {
    validateSnapshot(value);
    const audit = engine.audit(value.source.text, value.target.text, { sourceLayout: value.source.layout, targetLayout: value.target.layout, sameBasis: value.sameBasis, demo: value.demo, sourceName: value.source.name, targetName: value.target.name });
    audit.created = value.created;
    return audit;
  }
  function applyReviews(audit, reviews) {
    if (reviews.length !== audit.findings.length) throw new Error('Saved review list is incomplete.');
    const findings = group(audit.findings, fingerprint);
    for (const review of reviews) {
      const candidates = findings.get(review.key);
      if (!candidates || candidates.length !== 1) throw new Error('Saved review evidence no longer matches the exports. Recreate this audit from the original CSV files.');
      candidates[0].disposition = review.disposition; candidates[0].note = review.note;
    }
  }
  function readProject(text) {
    if (bytes(text) > PROJECT_LIMIT) throw new Error('Project exceeds the 50 MB limit.');
    let p;
    try { p = JSON.parse(text); } catch { throw new Error('This is not a valid audit project JSON file.'); }
    if (!p || p.format !== 'migration-audit-project' || p.formatVersion !== 1 || p.engineVersion !== '0.2.0') throw new Error('Unsupported audit project version.');
    if (typeof p.name !== 'string' || p.name.length > 120) throw new Error('Invalid project name.');
    const current = restoreSnapshot(p.current);
    let previous = null;
    if (p.previous !== null) {
      previous = restoreSnapshot(p.previous); applyReviews(previous, p.previous.reviews); recheck(previous, current);
    }
    applyReviews(current, p.current.reviews);
    // Derived results are always recalculated. Unknown imported fields are not trusted.
    return { name: p.name, inputs: { source: p.current.source, target: p.current.target }, audit: current, previous: previous ? snapshot({ source: p.previous.source, target: p.previous.target }, previous) : null };
  }
  function writeProject(name, inputs, audit, previous = null) {
    if (!audit) throw new Error('Run a comparison before saving.');
    const p = { format: 'migration-audit-project', formatVersion: 1, engineVersion: '0.2.0', name: name.trim(), current: snapshot(inputs, audit), previous };
    const text = JSON.stringify(p);
    readProject(text); // Verify that the generated file can be reopened before offering a download.
    return text;
  }
  const api = { fingerprint, recheck, snapshot, readProject, writeProject, PROJECT_LIMIT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AuditProject = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
