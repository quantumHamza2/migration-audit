(function(root){
  'use strict';
  function warnings(a){
    const result=[];
    if(!a.sameBasis) result.push('Price checks are off. Confirm a matching currency and pricing basis to compare regular prices.');
    if(!a.source.publicationAvailable) result.push('The original file has no Published column. Visibility could not be checked.');
    else if(a.source.items.some(x=>!['true','false','yes','no','1','0','-1','2'].includes(x.published.toLowerCase()))) result.push('Some source publication values are missing or unrecognized. Only explicitly published original items are assessed.');
    if(a.matched===0) result.push('No unique SKU pairs matched. These exports cannot establish field-level agreement.');
    if(a.source.skipped.length) result.push(`${a.source.skipped.length} original record(s) were excluded. Review skipped records below.`);
    if(a.priceChecked<a.matched&&a.sameBasis) result.push(`${a.matched-a.priceChecked} matched pair(s) did not receive a numeric price comparison. Review sale prices and incomplete values.`);
    return result;
  }
  function csv(a){
    // Prefix spreadsheet formula initiators before quoting; quoting alone does not prevent execution.
    const cell=value=>'"'+String(value??'').replace(/^[\s]*([=+@-])/,"'$1").replace(/"/g,'""')+'"';
    const rows=[['SKU','Finding','Category','Review status','Reviewer note','Source records','Destination records','Source prices','Destination prices','Recheck status']];
    for(const f of a.findings) rows.push([f.sku,f.title,f.kind,f.disposition,f.note,f.source.map(x=>x.record).join('; '),f.target.map(x=>x.record).join('; '),f.source.map(x=>x.price).join('; '),f.target.map(x=>x.price).join('; '),f.recheckState||'']);
    return '\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n');
  }
  let dbPromise;
  function db(){
    if(!dbPromise) dbPromise=new Promise((resolve,reject)=>{
      if(!root.indexedDB) return reject(new Error('Local draft storage is unavailable. Download a project file instead.'));
      const req=root.indexedDB.open('migration-audit',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('drafts');
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(new Error('Local storage could not be opened. Download a project file instead.'));
      req.onblocked=()=>reject(new Error('Local storage is blocked by another tab. Download a project file instead.'));
    });
    return dbPromise;
  }
  async function storage(action,value){
    const connection=await db();
    return new Promise((resolve,reject)=>{
      const tx=connection.transaction('drafts',action==='get'?'readonly':'readwrite');
      const store=tx.objectStore('drafts');
      const req=action==='get'?store.get('current'):action==='delete'?store.delete('current'):store.put(value,'current');
      let result; req.onsuccess=()=>{result=req.result};
      tx.oncomplete=()=>resolve(result);
      tx.onerror=tx.onabort=()=>reject(new Error('Draft could not be stored. Download a project file to keep your work.'));
    });
  }
  const api={warnings,csv,storage};
  if(typeof module!=='undefined'&&module.exports) module.exports=api; else root.AuditWorkspace=api;
})(typeof globalThis!=='undefined'?globalThis:this);
