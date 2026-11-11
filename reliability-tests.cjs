const {test}=require('node:test');const assert=require('node:assert/strict');
const C=require('./core.js'),D=require('./demo.js'),W=require('./workspace.js'),P=require('./project.js'),R=require('./report.js');
test('rejects unsupported-only, blank-delimiter, binary and oversized exports',()=>{
 for(const v of [',,,\n,,,','a\n\u0000','a\n'+'x'.repeat(10*1024*1024)]) assert.throws(()=>C.parseCSV(v));
 assert.throws(()=>C.normalize('Type,SKU,Name,Regular price\nvariable,P,Parent,10','source'),/no supported/);
 assert.throws(()=>C.normalize('Handle,Title,SKU,Price,Image Src\nx,,,,https://example.com/x.png','target'),/no supported/);
 assert.throws(()=>C.normalize(D.source,'invalid'),/Unknown/);
});
test('missing source publication and disabled prices appear in report coverage',()=>{
 const a=C.audit('Type,SKU,Name,Regular price\nsimple,A,Test,1','Handle,Title,SKU,Price\na,Test,A,1');
 assert.ok(W.warnings(a).some(x=>x.includes('Published column')));
 assert.ok(R.report(a).includes('Price checks are off'));
 assert.ok(R.report(a).includes('Published column'));
});
test('pending review is a recognized source publication value, never assessed as published',()=>{
 const a=C.audit('Type,SKU,Name,Regular price,Published\nsimple,A,Test,1,2','Handle,Title,SKU,Price\na,Test,A,1',{sameBasis:true});
 assert.equal(a.publicationChecked,0);assert.equal(W.warnings(a).length,0);
});
test('spreadsheet export neutralizes formulas, quotes commas and preserves multiline notes',()=>{
 const a=C.audit(D.source,D.target,{sameBasis:true});a.findings[0].sku='=1+1';a.findings[0].note='  @SUM(1,2)\n"review"';
 const csv=W.csv(a),parsed=C.parseCSV(csv);
 assert.equal(parsed.records[0].data.SKU,"'=1+1");assert.equal(parsed.records[0].data['Reviewer note'],"'@SUM(1,2)\n\"review\"");
 assert.equal(parsed.records.length,a.findings.length);
});
test('5,000-row catalog round trip and recheck keep complete counts',()=>{
 const source='Type,SKU,Name,Regular price,Published\n'+Array.from({length:5000},(_,i)=>`simple,SKU-${i},Product ${i},${i}.00,1`).join('\n');
 const target='Handle,Title,SKU,Price,Published,Status\n'+Array.from({length:5000},(_,i)=>`product-${i},Product ${i},SKU-${i},${i+1},true,active`).join('\n');
 const a=C.audit(source,target,{sameBasis:true});assert.equal(a.matched,5000);assert.equal(a.findings.length,5000);
 a.findings[4999].note='Last record reviewed';
 const inputs={source:{name:'source.csv',text:source},target:{name:'target.csv',text:target}};
 const restored=P.readProject(P.writeProject('Large catalog',inputs,a));assert.equal(restored.audit.findings[4999].note,'Last record reviewed');
 const next=P.recheck(a,C.audit(source,target,{sameBasis:true}));assert.equal(next.recheck.unchanged,5000);
});
test('CSV property fixtures round trip punctuation, Unicode and line endings',()=>{
 const values=['plain','a,b','a"b','line\nnext','line\r\nnext','é / 你好','0000123','<script>'];
 for(const a of values)for(const b of values){const quote=x=>'"'+x.replace(/"/g,'""')+'"';const r=C.parseCSV('A,B\r\n'+quote(a)+','+quote(b)).records[0];assert.equal(r.data.A,a);assert.equal(r.data.B,b);}
});

test('all five catalog formats round trip in either role with evidence and pricing intact',()=>{
 const fs=require('node:fs'),read=name=>fs.readFileSync(require.resolve('./'+name),'utf8');
 const formats=[
  ['WooCommerce','Type,Name,SKU,Regular price\nsimple,Coat,001,32'],
  ['Shopify','Handle,Title,Variant SKU,Variant Price\ncoat,Coat,001,32'],
  ['Square','Item Name,Variation Name,SKU,Price\nCoat,Small,001,32'],
  ['Adobe Commerce','sku,product_type,name,price\n001,simple,Coat,32'],
  ['Custom catalog','Code,Label,Amount\n001,Coat,32',{format:'mapped',mapping:{sku:'Code',title:'Label',price:'Amount'}}]
 ];
 for (const [sourcePlatform,sourceText,sourceLayout={format:'auto'}] of formats)
  for(const [targetPlatform,targetText,targetLayout={format:'auto'}] of formats){
   const options={sourceLayout,targetLayout,sameBasis:true};
   const a=C.audit(sourceText,targetText,options);
   const file=(text,layout)=>({name:'catalog.csv',text,layout});
   const restored=P.readProject(P.writeProject('Test',{source:file(sourceText,sourceLayout),target:file(targetText,targetLayout)},a)).audit;
   assert.equal(restored.source.platform,sourcePlatform);
   assert.equal(restored.target.platform,targetPlatform);
   assert.equal(restored.matched,1);assert.equal(restored.priceChecked,1);
   assert.equal(restored.findings.length,0);
  }
 const sample=C.audit(read('sample-square.csv'),read('sample-adobe.csv'),{sourceLayout:{format:'auto'},targetLayout:{format:'auto'},sameBasis:true});
 assert.equal(sample.matched,4);assert.equal(sample.priceChecked,3);
 assert.deepEqual(sample.findings.map(f=>f.code).sort(),['price-change','sale-price','source-only','target-only']);
 assert.match(R.report(sample),/Original price 64 → new price 6.40/);
});

test('merchant draft changes just the confirmed price, retaining quoted fields and CRLF',async()=>{
 const merchant=require('./merchant.cjs');
 const source='Type,Name,SKU,Regular price\nsimple,Coat,001,40';
 const target='\uFEFFHandle,Title,Variant SKU,Variant Price,Notes\r\ncoat,"Coat, long",001,4,"keep\r\nthis"\r\n';
 const audit=C.audit(source,target,{sameBasis:true});
 const project=P.writeProject('Coats',{source:{name:'a.csv',text:source},target:{name:'b.csv',text:target}},audit);
 const draft=merchant.priceDraft(project);
 assert.equal(draft.text,target.replace(',001,4,',',001,40,'));
 assert.equal(draft.remaining,0);
 const local=await merchant.answer(project,{question:'Why did 001 change price?'},{configured:false});
 assert.match(local.items[0].text,/40 → new price 4/);
 const fake={configured:true,run:async(role,data)=>{
  assert.equal(data.question,'Explain price changes');
  assert.equal(data.evidence[1].id,local.items[0].id);
  return {advice:{summary:'Review the coat price.',recommendations:[]}};
 }};
 assert.equal((await merchant.answer(project,{question:'Explain price changes',ai:true},fake)).mode,'AI assistant');
});
