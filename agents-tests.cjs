'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {WorkflowEngine}=require('./agents/engine.cjs'),{OpenAIProvider,validate}=require('./agents/provider.cjs'),Workers=require('./agents/workers.cjs');
const P=require('./project.js'),C=require('./core.js'),D=require('./demo.js');
const project=()=>P.writeProject('Test migration',{source:{name:'source.csv',text:D.source},target:{name:'target.csv',text:D.target}},C.audit(D.source,D.target,{sameBasis:true}));
async function setup(t,provider){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'migration-agents-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const engine=new WorkflowEngine({directory:dir,provider});await engine.init();return engine;}
test('orchestrator hands off, requires approval, persists and never claims migration completion',async t=>{
 const e=await setup(t);let r=await e.create(project());assert.equal(r.tasks.length,5);assert.equal(r.project,undefined);
 r=await e.advance(r.id,r.revision);assert.equal(r.tasks[0].status,'completed');
 r=await e.advance(r.id,r.revision);assert.equal(r.status,'awaiting_approval');
 const blocked=await e.advance(r.id,r.revision);assert.equal(blocked.revision,r.revision);assert.equal(blocked.tasks.find(t=>t.id==='validation').status,'pending');
 await assert.rejects(e.approve(r.id,r.revision,''),/note/);await assert.rejects(e.approve(r.id,0,'reviewed'),/changed/);
 r=await e.approve(r.id,r.revision,'Reviewed comparison-only plan.');r=await e.advance(r.id,r.revision);assert.equal(r.status,'analysis_complete');
 assert.equal(r.tasks.find(t=>t.id==='migration').status,'blocked');assert.equal(r.tasks.find(t=>t.id==='launch').status,'blocked');
 assert.equal((await e.advance(r.id,r.revision)).revision,r.revision);assert.equal((await e.load(r.id)).approval.projectHash,r.projectHash);
 assert.equal(r.tasks.find(t=>t.id==='validation').result.evidence[0].value.totalFindings,6);
});
test('AI execution cannot start without configured provider and data consent',async t=>{
 const e=await setup(t);await assert.rejects(e.create(project(),{mode:'ai',consent:true}),/configured/);
 const configured=await setup(t,{configured:true});await assert.rejects(configured.create(project(),{mode:'ai'}),/consent/);
 await assert.rejects(e.create(project(),{mode:'invented'}),/Unknown/);await assert.rejects(e.create('{}'),/./);
});
test('concurrent execution and stale revisions cannot duplicate tasks',async t=>{
 let release,entered;const started=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
 const e=await setup(t,{configured:true,run:async(role,data)=>{entered();await gate;return {advice:Workers.localSummary(role.id,data)};}});
 const r=await e.create(project(),{mode:'ai',consent:true});const first=e.advance(r.id,r.revision);await started;
 await assert.rejects(e.advance(r.id,r.revision),/already running/);release();await first;await assert.rejects(e.advance(r.id,r.revision),/changed/);
});
test('failed tasks retry without rerunning completed tasks and stop at budget',async t=>{
 let calls=[];const e=await setup(t,{configured:true,run:async(role,data)=>{calls.push(role.id);if(role.id==='mapping')throw Error('Temporary failure');return {advice:Workers.localSummary(role.id,data)};}});
 let r=await e.create(project(),{mode:'ai',consent:true});r=await e.advance(r.id,r.revision);
 for(let i=0;i<3;i++){r=await e.advance(r.id,r.revision);assert.equal(r.status,'failed');}
 assert.deepEqual(calls,['discovery','mapping','mapping','mapping']);await assert.rejects(e.advance(r.id,r.revision),/retry limit/);
});
test('restart preserves completed work and marks interrupted work for explicit retry',async t=>{
 const e=await setup(t);let r=await e.create(project());r=await e.advance(r.id,r.revision);const stored=await e.load(r.id);stored.tasks[1].status='running';stored.status='running';await e.save(stored);
 const restart=new WorkflowEngine({directory:e.directory});await restart.recover();const recovered=await restart.load(r.id);
 assert.equal(recovered.tasks[0].status,'completed');assert.equal(recovered.tasks[1].status,'failed');assert.equal(recovered.status,'failed');
});
test('workers report unmapped fields, skipped records and deterministic evidence',()=>{
 const d=Workers.facts(project(),'discovery'),m=Workers.facts(project(),'mapping');assert.equal(d.evidence[0].value.skipped.length,1);assert.equal(m.evidence[0].value[0].source,'SKU');assert.ok(m.evidence[2].value.source.includes('Type'));assert.throws(()=>Workers.facts(project(),'migration'),/not implemented/);
});
test('AI adapter validates evidence, refuses incomplete responses and protects credentials',async()=>{
 const data=Workers.facts(project(),'mapping');assert.throws(()=>validate({summary:'x',recommendations:[{text:'x',evidenceIds:['invented']}],questions:[]},data.evidence),/references/);
 let request;const provider=new OpenAIProvider({key:'test-key-not-real',model:'test-model',fetchImpl:async(url,options)=>{request=JSON.parse(options.body);return {ok:true,json:async()=>({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(Workers.localSummary('mapping',data))}]}]})};}});
 const result=await provider.run(Workers.roles[1],data);assert.equal(result.advice.recommendations.length,1);assert.equal(request.store,false);assert.equal(request.text.format.strict,true);assert.ok(!request.input.includes('test-key-not-real'));assert.ok(!request.input.includes('Canvas tote'));
 provider.fetch=async()=>({ok:true,json:async()=>({status:'incomplete',output:[]})});await assert.rejects(provider.run(Workers.roles[1],data),/incomplete/);
 provider.fetch=async()=>({ok:false,status:429});await assert.rejects(provider.run(Workers.roles[1],data),/429/);
 provider.fetch=async()=>({ok:true,json:async()=>({status:'completed',output:[{content:[{type:'refusal'}]}]})});await assert.rejects(provider.run(Workers.roles[1],data),/declined/);
});
test('workflow IDs cannot traverse storage paths',async t=>{const e=await setup(t);await assert.rejects(e.load('../../private'),/Invalid/);});
