'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const Project=require('../project.js'),Workers=require('./workers.cjs');
const digest=x=>createHash('sha256').update(x).digest('hex');
class WorkflowEngine{
 constructor({directory,provider}){this.directory=directory;this.provider=provider;this.locks=new Set();}
 async init(){await fs.mkdir(this.directory,{recursive:true,mode:0o700});}
 file(id){if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid workflow ID.');return path.join(this.directory,id+'.json');}
 async save(run){run.revision++;run.updated=new Date().toISOString();const temp=this.file(run.id)+'.tmp';const handle=await fs.open(temp,'w',0o600);try{await handle.writeFile(JSON.stringify(run));await handle.sync();}finally{await handle.close();}await fs.rename(temp,this.file(run.id));}
 event(run,role,type,message){run.events.push({sequence:run.events.length+1,at:new Date().toISOString(),role,type,message});}
 async load(id){return JSON.parse(await fs.readFile(this.file(id),'utf8'));}
 view(run){const {project,...rest}=run;return rest;}
 async list(){const files=await fs.readdir(this.directory);const runs=await Promise.all(files.filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>this.load(n.slice(0,-5))));return runs.sort((a,b)=>b.updated.localeCompare(a.updated)).map(r=>({id:r.id,name:r.name,status:r.status,mode:r.mode,updated:r.updated}));}
 async create(project,{mode='local',consent=false,reportOnly=false}={}){
  if(!['local','ai'].includes(mode))throw Error('Unknown execution mode.');
  const parsed=Project.readProject(project);
  if(mode==='ai'&&(!consent||!this.provider?.configured))throw Error('AI needs a configured provider and explicit consent to share evidence.');
  const run={version:1,id:randomUUID(),name:parsed.name,project,projectHash:digest(project),mode,consent,reportOnly:reportOnly && mode==='local',revision:0,status:'ready',created:new Date().toISOString(),updated:'',approval:null,tasks:Workers.roles.map(r=>({id:r.id,status:r.available?'pending':'blocked',attempts:0,result:null,error:null})),events:[]};
  this.event(run,'orchestrator','created',mode==='ai'?'AI-assisted workflow created.':'Local evidence workflow created. No AI calls.');await this.save(run);return this.view(run);
 }
 async exclusive(id,action){if(this.locks.has(id))throw Error('This workflow is already running. Refresh its status.');this.locks.add(id);try{return await action(await this.load(id));}finally{this.locks.delete(id);}}
 async recover(){for(const item of await this.list()){await this.exclusive(item.id,async r=>{let changed=false;for(const t of r.tasks)if(t.status==='running'){t.status='failed';t.error='Server stopped during this task. Retry explicitly; an AI request may already have been charged.';changed=true;}if(changed){r.status='failed';this.event(r,'orchestrator','interrupted','Unfinished task recovered. Completed work retained.');await this.save(r);}});}}
 async advance(id,revision){return this.exclusive(id,async r=>{
  if(r.revision!==revision)throw Error('Workflow changed. Refresh before continuing.');
  if(r.status==='analysis_complete'||r.status==='awaiting_approval')return this.view(r);
  const task=['discovery','mapping','validation'].map(id=>r.tasks.find(t=>t.id===id)).find(t=>t.status!=='completed');
  if(!task)return this.view(r);
  if(task.id==='validation'&&!r.reportOnly&&!r.approval)throw Error('Approve the mapping plan before validation.');
  if(task.attempts>=3)throw Error('Task retry limit reached. Create a new workflow after resolving the failure.');
  task.status='running';task.attempts++;task.error=null;r.status='running';this.event(r,task.id,'started',`Attempt ${task.attempts} started.`);await this.save(r);
  try{
   const evidence=Workers.facts(r.project,task.id);
   const role=Workers.roles.find(x=>x.id===task.id);
   const result=r.mode==='ai'?await this.provider.run(role,evidence):{advice:Workers.localSummary(task.id,evidence),usage:null,model:null};
   task.result={...evidence,...result,execution:r.mode==='ai'?'AI-assisted':'Deterministic local worker'};task.status='completed';
   r.status=task.id==='mapping'&&!r.reportOnly?'awaiting_approval':task.id==='validation'?'analysis_complete':'ready';
   this.event(r,task.id,'completed',task.id==='validation'?'Export analysis finished. Migration and launch remain blocked.':'Evidence handed back to the orchestrator.');
  }catch(e){task.status='failed';task.error=e.message;r.status='failed';this.event(r,task.id,'failed',e.message);}
  await this.save(r);return this.view(r);
 });}
 async approve(id,revision,note){return this.exclusive(id,async r=>{
  if(r.revision!==revision)throw Error('Workflow changed. Refresh before approving.');
  if(r.status!=='awaiting_approval'||r.tasks.find(t=>t.id==='mapping').status!=='completed')throw Error('No mapping plan is waiting for approval.');
  if(typeof note!=='string'||!note.trim()||note.length>1000)throw Error('Add a review note (1–1,000 characters).');
  r.approval={at:new Date().toISOString(),note:note.trim(),projectHash:r.projectHash,planHash:digest(JSON.stringify(r.tasks.find(t=>t.id==='mapping').result)),scope:'Export validation only; no store writes'};
  r.status='ready';this.event(r,'orchestrator','approved','Mapping plan approved for export validation only.');await this.save(r);return this.view(r);
 });}
}
module.exports={WorkflowEngine};
