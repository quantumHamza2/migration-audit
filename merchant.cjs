'use strict';
const Core = require('./core.js');
const Project = require('./project.js');
const Report = require('./report.js');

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

async function answer(project, request, provider) {
  const q = request.question;
  if (typeof q !== 'string' || !q.trim() || q.length > 600) throw Error('Enter a question of up to 600 characters.');
  const {audit} = Project.readProject(project);
  const open = Report.prioritize(audit.findings.filter(f=>f.disposition==='open'));
  const words = q.trim().toLowerCase();
  const exact = open.filter(f => [f.sku,f.source[0]?.title,f.target[0]?.title].some(s=>s && words.includes(s.toLowerCase())));
  const categories = [
    [/pric|cost|discount|sale/,['price-change','invalid-price','sale-price']],
    [/missing|absent|extra|unmatched/,['source-only','target-only']],
    [/publish|visib|hidden|draft/,['publication-change','publication-unknown']],
    [/duplicate|blank|identifier/,['duplicate-sku','blank-sku']]
  ];
  const codes = categories.filter(([pattern])=>pattern.test(words)).flatMap(([,v])=>v);
  const relevant = exact.length ? exact : codes.length ? open.filter(f=>codes.includes(f.code)) : open;
  const items = relevant.slice(0,6).map(f=>({id:f.id,text:Report.explain(f),action:f.message}));
  const eligible = open.filter(f=>f.code==='price-change').length;
  const prepare = /fix|correct|prepare|restore/.test(words) && /pric/.test(words);
  let message = exact.length || codes.length ? relevant.length+' matching findings in these exports.' : Report.summary(audit);
  if (prepare) message = eligible ? 'You can restore the original regular price on '+eligible+' uniquely matched items in a destination CSV. Preparing the draft runs the audit again.' : 'There are no confirmed regular price changes to restore.';
  if (/why|cause|reason/.test(words) && relevant.some(f=>f.code==='price-change')) message += ' The files show the two recorded prices. To establish why the price changed, check the destination import settings or the price list used during migration.';
  if (!exact.length && !codes.length && !/first|attention|next|summary|overview|check|help|migration|status/.test(words))
    message = 'I can look up open findings by SKU or product name, show pricing and visibility changes, and prepare price corrections. Here are the first findings in this migration.';
  const reply = {message,items,eligible,mode:'Catalog assistant'};
  if (!request.ai) return reply;
  if (!provider.configured) return {...reply,notice:'AI is offline. Showing the local catalog answer.'};
  try {
    const evidence = [{id:'coverage',value:{matched:audit.matched,pricesCompared:audit.priceChecked,openFindings:open.length,matchingFindings:relevant.length}},...items.map(i=>({id:i.id,value:i.text+' '+i.action}))];
    const result = await provider.run({name:'Merchant assistant',description:'Answer the merchant question concisely using the provided evidence. Give a practical next step. If the evidence is insufficient, say what is missing.'},{question:q,evidence});
    return {...reply,mode:'AI assistant',message:result.advice.summary,advice:result.advice.recommendations};
  } catch { return {...reply,notice:'AI could not complete this answer. Showing the local catalog evidence.'}; }
}
module.exports={priceDraft,answer};
