'use strict';
const Core = require('./core.js');
const Project = require('./project.js');

function priceDraft(project) {
  const {audit, inputs} = Project.readProject(project);
  const edits = audit.findings.filter(f => f.code === 'price-change' && f.disposition === 'open');
  if (!edits.length) throw Error('There are no confirmed regular price differences to correct.');
  // Preserve the original file byte-for-byte outside the specific price cells.
  // The CSV parser already validated quoting, row widths and unique columns.
  const column = Core.parseCSV(inputs.target.text).headers.indexOf(audit.target.keys.price);
  const replacements = new Map(edits.map(f => [f.target[0].record, f.source[0].price]));
  const raw = inputs.target.text.replace(/^\uFEFF/, '');
  let cursor = 0;
  const parts = [];
  Core.parseCSV(raw,(record,positions) => {
    if (!replacements.has(record)) return;
    const [start,end] = positions[column];
    parts.push(raw.slice(cursor,start), replacements.get(record));
    cursor = end;
  });
  parts.push(raw.slice(cursor));
  const text = (inputs.target.text.startsWith('\uFEFF') ? '\uFEFF' : '') + parts.join('');
  const checked = Core.audit(inputs.source.text,text,{sameBasis:audit.sameBasis,sourceLayout:inputs.source.layout,targetLayout:inputs.target.layout});
  // Only issue a file if every eligible discrepancy cleared and every other finding survived.
  // A visibility finding on a corrected SKU legitimately contains a changed price in its evidence.
  const identities = list => list.map(f => [f.code,f.sku,f.source.map(x=>x.record),f.target.map(x=>x.record)]).map(value=>JSON.stringify(value)).sort();
  if (checked.matched !== audit.matched || checked.priceChecked !== audit.priceChecked ||
      JSON.stringify(identities(checked.findings)) !== JSON.stringify(identities(audit.findings.filter(f=>!edits.includes(f)))))
    throw Error('Draft verification failed. Keep the original file and review these prices manually.');
  return {text,count:edits.length,remaining:checked.findings.length,filename:'proposed-'+inputs.target.name};
}

module.exports={priceDraft};
