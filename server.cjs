'use strict';
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomBytes,timingSafeEqual}=require('node:crypto');
const {WorkflowEngine}=require('./agents/engine.cjs'),{OpenAIProvider}=require('./agents/provider.cjs'),{roles}=require('./agents/workers.cjs');
const ClientReport = require('./client-report.cjs');
const Project = require('./project.js');
const Merchant = require('./merchant.cjs');
const Assistant = require('./assistant/index.cjs');
const {ClaudeAssistant} = require('./assistant/claude.cjs');
const ROOT=__dirname;
const assets=new Set(['sample-square.csv','sample-adobe.csv','index.html','review.html','team.html','client.css','client.js','styles.css','icon.svg','app.js','core.js','demo.js','project.js','report.js','workspace.js','workflow.html','workflow.css','workflow.js','README.md','ARCHITECTURE.md','sample-report.html','sample-recheck-report.html','sample-project.json','demo-woocommerce.csv','demo-shopify.csv','demo-shopify-corrected.csv']);
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.json':'application/json','.csv':'text/csv','.md':'text/plain'};
async function createServer({directory=path.join(os.homedir(),'.migration-audit','workflows'),provider=new OpenAIProvider(),assistant=new ClaudeAssistant()}={}){
 const engine=new WorkflowEngine({directory,provider});await engine.init();await engine.recover();
 const token=randomBytes(32).toString('hex');
 const server=http.createServer(async(req,res)=>{
  const address=server.address(),authority=`127.0.0.1:${address.port}`,origin=`http://${authority}`;
  const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
  // Loopback only, strict Host and same-origin mutations prevent drive-by requests.
  if(req.headers.host!==authority)return send(403,{error:'Use the local 127.0.0.1 address.'});
  const url=new URL(req.url,origin);
  try{
   if(url.pathname.startsWith('/api/')){
    if(req.headers.origin&&req.headers.origin!==origin)return send(403,{error:'Cross-origin requests are not allowed.'});
    if(req.method==='GET'&&url.pathname==='/api/status')return send(200,{token,aiConfigured:provider.configured,assistantAI:assistant.configured,assistantModel:assistant.configured?assistant.model:null,roles,storage:'Saved on this computer',mode:'Local single-user development server'});
    if(req.method==='GET'&&url.pathname==='/api/workflows')return send(200,await engine.list());
    const reportRoute = url.pathname.match(/^\/api\/reports\/([a-f0-9-]{36})(\/download)?$/);
    if (req.method === 'GET' && reportRoute) {
      const run = await engine.load(reportRoute[1]);
      if (reportRoute[2]) {
        const html = ClientReport.download(run.project);
        res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'attachment; filename="catalog-audit.html"', 'Cache-Control': 'no-store'});
        return res.end(html);
      }
      return send(200, ClientReport.overview(run.id, Project.readProject(run.project).audit));
    }
    const match=url.pathname.match(/^\/api\/workflows\/([a-f0-9-]{36})(?:\/(advance|approve|project))?$/);
    if(req.method==='GET'&&match){const run=await engine.load(match[1]);if(match[2]==='project'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Content-Disposition':'attachment; filename="workflow-audit.project.json"'});return res.end(run.project);}if(!match[2])return send(200,engine.view(run));}
    if(req.method!=='POST')return send(404,{error:'Unknown endpoint.'});
    const auth=String(req.headers['x-workflow-token']||'');
    if(auth.length!==token.length||!timingSafeEqual(Buffer.from(auth),Buffer.from(token)))return send(403,{error:'Reload this page to reconnect.'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'Expected JSON.'});
    let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>55*1024*1024)return send(413,{error:'Request is too large.'});chunks.push(chunk);}
    let body;try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{return send(400,{error:'Invalid JSON.'});}
    const merchantRoute = url.pathname.match(/^\/api\/reports\/([a-f0-9-]{36})\/(ask|price-draft|recheck)$/);
    if (merchantRoute) {
      const run = await engine.load(merchantRoute[1]);
      if (merchantRoute[2] === 'recheck') {
        const previous = Project.readProject(run.project);
        const target = {...body.target, layout:previous.inputs.target.layout};
        const nextPlatform = require('./core.js').normalize(target.text,'target',target.layout).platform;
        if (nextPlatform !== previous.audit.target.platform) throw Error('Choose an updated export from the same destination platform.');
        const fresh = await ClientReport.generate(engine,{source:previous.inputs.source,target,sameBasis:previous.audit.sameBasis});
        return send(201,fresh);
      }
      const result = merchantRoute[2] === 'ask' ? await Assistant.ask(run.project,body,assistant,e=>console.error('Assistant:',e?.constructor?.name,e?.status||'',e?.message)) : Merchant.priceDraft(run.project);
      return send(200,result);
    }
    if (url.pathname === '/api/reports') return send(201, await ClientReport.generate(engine, body));
    if(url.pathname==='/api/workflows')return send(201,await engine.create(body.project,{mode:body.mode,consent:body.consent===true}));
    if(match&&match[2]==='advance')return send(200,await engine.advance(match[1],body.revision));
    if(match&&match[2]==='approve')return send(200,await engine.approve(match[1],body.revision,body.note));
    return send(404,{error:'Unknown endpoint.'});
   }
   if(req.method!=='GET'&&req.method!=='HEAD')return send(405,{error:'Method not allowed.'});
   const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
   if(!assets.has(name))return send(404,{error:'Not found.'});
   const data=await fs.readFile(path.join(ROOT,name));res.writeHead(200,{'Content-Type':types[path.extname(name)]||'text/plain','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});res.end(req.method==='HEAD'?undefined:data);
  }catch(e){send(e.code==='ENOENT'?404:400,{error:e.code==='ENOENT'?'Workflow not found.':e.message});}
 });
 return {server,engine};
}
if(require.main===module){createServer({directory:process.env.MIGRATION_DATA_DIR||undefined}).then(({server})=>{const port=Number(process.env.PORT||8766);server.listen(port,'127.0.0.1',()=>console.log(`Migration workspace: http://127.0.0.1:${port}/workflow.html`));server.on('error',e=>{console.error(e.message);process.exitCode=1;});}).catch(e=>{console.error(e.message);process.exitCode=1;});}
module.exports={createServer};
