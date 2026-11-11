'use strict';
const Core=require('../core.js'), Project=require('../project.js'), Workspace=require('../workspace.js');
const roles=[
 {id:'discovery',name:'Discovery',description:'Inventory exports and identify gaps before planning.',tools:['inspect_exports'],available:true},
 {id:'mapping',name:'Mapping',description:'Document supported field mappings and unresolved decisions.',tools:['inspect_schema'],available:true},
 {id:'migration',name:'Migration',description:'Transfer approved records to the destination store.',tools:[],available:false},
 {id:'validation',name:'Validation',description:'Recompute checks and reconcile both exports.',tools:['audit_catalogs'],available:true},
 {id:'launch',name:'Launch',description:'Check redirects, live-store readiness and handover.',tools:[],available:false}
];
function context(project){return Project.readProject(project);}
function facts(project,id){
 const p=context(project), a=p.audit;
 if(id==='discovery')return {scope:'Export inventory only; no live store access.',evidence:[
  {id:'source_inventory',value:{records:a.source.total,inScope:a.source.items.length,skipped:a.source.skipped}},
  {id:'destination_inventory',value:{records:a.target.total,inScope:a.target.items.length,skipped:a.target.skipped}},
  {id:'coverage',value:Workspace.warnings(a)},
  {id:'scope_limits',value:['Catalog product records only','Customers, orders, media, redirects, inventory and live checkout are not covered','Custom CSV fields can be mapped by column']}
 ]};
 if(id==='mapping'){
  const s=Core.parseCSV(p.inputs.source.text).headers,t=Core.parseCSV(p.inputs.target.text).headers;
  const fields={sku:'Match unique SKUs exactly.',title:'Use product names to identify records.',price:'Compare prices only on an equivalent basis.',sale:'Flag promotional prices for review.',published:'Check destination visibility for originally published items.'};
  const rows=Object.entries(fields).map(([key,rule])=>({field:key,source:a.source.keys[key]||null,target:a.target.keys[key]||null,rule}));
  return {scope:'Comparison mapping proposal, not an import transformation.',evidence:[{id:'field_mapping',value:rows},{id:'pricing_basis',value:a.sameBasis},{id:'unmatched_columns',value:{source:s.filter(h=>!rows.some(r=>r.source===h)),target:t.filter(h=>!rows.some(r=>r.target===h))}},{id:'mapping_limits',value:'Unlisted columns are not mapped for transfer. Approval permits validation only, never store writes.'}]};
 }
 if(id==='validation')return {scope:'Recomputed export checks. Reviewed exceptions remain visible.',evidence:[{id:'check_totals',value:{matched:a.matched,prices:a.priceChecked,publication:a.publicationChecked,totalFindings:a.findings.length,open:a.findings.filter(f=>f.disposition==='open').length,expected:a.findings.filter(f=>f.disposition==='expected').length}},{id:'finding_categories',value:Object.fromEntries([...new Set(a.findings.map(f=>f.code))].map(c=>[c,a.findings.filter(f=>f.code===c).length]))},{id:'coverage',value:Workspace.warnings(a)},{id:'validation_limits',value:'A completed validation task is not a completed migration or a launch certification.'}]};
 throw new Error('This worker is not implemented.');
}
function localSummary(id,data){
 const text={discovery:'Inventory completed from your exports. Resolve skipped records and missing coverage before planning a transfer.',mapping:'Supported comparison fields have been mapped. Review the field table and limitations before approving validation.',validation:'Export validation completed. Resolve open findings in Catalog review; no store changes or launch checks were performed.'};
 return {summary:text[id],recommendations:[{text:'Review the evidence and scope limitations.',evidenceIds:data.evidence.map(e=>e.id)}],questions:[]};
}
module.exports={roles,facts,localSummary};
