import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,cpSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {createStudio} from '../server/index.mjs';
import {agentMcpInstaller} from '../server/agent-install.mjs';
import {ProjectTools,toolCatalog} from '../skills/ontology-context-init/mcp/project-tools.mjs';
import {codegraphRepository} from './fixtures/codegraph-repo.mjs';
const exec=promisify(execFile),sha=s=>createHash('sha256').update(s).digest('hex');
async function fixture(t){const root=mkdtempSync(join(tmpdir(),'ontology-mcp-')),repo=join(root,'repo');await codegraphRepository(repo);const app=createStudio({runtime:join(root,'runtime'),noSeed:true,codegraphBuilder:async({workspace})=>cpSync(join(repo,'.codegraph'),join(workspace,'.codegraph'),{recursive:true})});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true})});const p=app.store.createProject('TEST ONLY MCP',repo,'local',null,'eleven'),url='http://127.0.0.1:'+app.server.address().port,config=join(repo,'.ontology-agent.json');writeFileSync(config,JSON.stringify({url,projectId:p.id}));return {root,repo,app,p,url,config,client:new ProjectTools(config)}}
function rpc(t,path,config){const child=spawn(process.execPath,[path,'--config',config],{cwd:tmpdir(),stdio:['pipe','pipe','pipe']});t.after(()=>child.kill());let count=0,stderr='';const pending=new Map();child.stderr.on('data',b=>stderr+=b);createInterface({input:child.stdout}).on('line',line=>{const d=JSON.parse(line);pending.get(d.id)?.(d);pending.delete(d.id)});child.on('exit',()=>{for(const done of pending.values())done({error:{message:'MCP exited'}})});const send=v=>child.stdin.write(JSON.stringify(v)+'\n'),request=(method,params)=>{const id=++count;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('RPC timeout: '+method+' '+stderr)),10000);pending.set(id,d=>{clearTimeout(timer);resolve(d)});send({jsonrpc:'2.0',id,method,params})})};return {child,send,request,stderr:()=>stderr}}
async function ontology(e){const g=e.app.codegraph.graph(e.p).graph,n=g.nodes.find(n=>n.kind==='class'),proof={path:n.filePath,line:n.startLine,sha256:sha(g.sources[n.filePath])},file=join(e.root,'model.json'),d={contexts:{},manifest:{},models:{},nodes:[{id:'account',model:'M1',label:n.name,evidence:[proof]},{id:'pay',model:'M2',label:'支付',evidence:[proof]}],edges:[{source:'pay',target:'account',type:'uses',evidence:[proof]}]};writeFileSync(file,JSON.stringify(d));return {sid:e.app.store.snapshot(e.p.id,file,d,'imported'),n,file,d}}
async function build(e){e.app.codegraph.start(e.p,{});await e.app.codegraph.pending;return e.app.codegraph.latest(e.p).graph_snapshot}
test('MCP catalogs expose only available capabilities and strict tool schemas',async t=>{const e=await fixture(t);assert.deepEqual((await e.client.list()).map(t=>t.name),['project_describe']);assert.equal(toolCatalog({ontology:true}).length,6);assert.equal(toolCatalog({codegraph:true}).length,6);assert.equal(toolCatalog({ontology:true,codegraph:true}).length,13);for(const [name,args]of [['ontology_search',{query:'账户'}],['project_describe',{projectId:'other'}],['code_search',{codeSnapshot:'x',query:'x'}],['code_impact',{codeSnapshot:'0'.repeat(16),nodeIds:Array(21).fill('x')}],['code_search',{codeSnapshot:'0'.repeat(16),query:'x',includeTests:'true'}]]){const r=await e.client.call(name,args);assert.equal(r.error.code,'INVALID_ARGUMENT')};assert.equal((await e.client.call('symbols',{})).error.code,'UNKNOWN_TOOL');assert.equal((await e.client.call('ontology_search',{snapshot:'s',query:'x'})).error.code,'CAPABILITY_UNAVAILABLE');assert.equal((await e.client.call('project_describe')).data.project.id,e.p.id)});
test('Native MCP queries real ontology, fixed graph, evidence and static impact with no source in neighbors',async t=>{const e=await fixture(t),cs=await build(e),{sid,n,file,d}=await ontology(e);assert.equal((await e.client.list()).length,13);const call=async(name,a)=>{const r=await e.client.call(name,a);assert.equal(r.ok,true,JSON.stringify(r));return r.data};const found=await call('ontology_search',{snapshot:sid,query:n.name});assert.ok(found.results.some(n=>n.id==='account'));const ctx=await call('ontology_context',{snapshot:sid,ids:['account'],requirement:'TEST ONLY'});assert.equal(ctx.files,undefined);assert.equal(ctx.manifest.repository,undefined);const code=await call('code_search',{codeSnapshot:cs,query:'OrderService'});assert.ok(code.results.length);assert.equal(code.metadata.root,undefined);const node=code.results.find(n=>n.kind==='method')||code.results[0];const symbol=await call('code_symbol',{codeSnapshot:cs,nodeId:node.id});assert.ok(symbol.node);const neighbors=await call('code_neighbors',{codeSnapshot:cs,nodeId:node.id,direction:'out'});assert.equal(neighbors.direction,'out');assert.equal(neighbors.snippets,undefined);const impact=await call('code_impact',{codeSnapshot:cs,nodeIds:[node.id],limit:1});assert.equal(impact.direction,'in');assert.equal(impact.sourceIncluded,false);assert.ok(impact.nodes.length<=1);const source=await call('code_evidence',{codeSnapshot:cs,nodeId:node.id});assert.equal(source.currentMatchesIndex,true);assert.ok(source.sha256);writeFileSync(join(e.repo,source.path),'// changed');const old=await call('code_evidence',{codeSnapshot:cs,nodeId:node.id});assert.equal(old.currentMatchesIndex,false);assert.equal(old.code,source.code);const combined=await call('development_context',{snapshot:sid,codeSnapshot:cs,ids:['account'],requirement:'TEST ONLY'});assert.ok(combined.mappings.length);assert.equal(combined.ontology.files,undefined);assert.equal(combined.code.snippets,undefined);assert.ok(combined.mappings.every(x=>x.status==='candidate'));assert.equal((await e.client.call('code_search',{codeSnapshot:'0'.repeat(16),query:'x'})).error.code,'CODE_VERSION_UNAVAILABLE');assert.equal((await e.client.call('ontology_search',{snapshot:'snapshot_foreign',query:'x'})).ok,false);assert.equal((await e.client.call('ontology_context',{snapshot:sid,baseline:'missing',ids:['account'],requirement:'x'})).ok,false);writeFileSync(file+'.next',JSON.stringify(d));e.app.store.snapshot(e.p.id,file+'.next',d,'imported');assert.equal((await call('ontology_search',{snapshot:sid,query:n.name})).snapshot.id,sid);const catalog=await (await fetch(e.url+'/api/projects/'+e.p.id+'/agent/tools')).json();assert.equal(catalog.tools.length,13);assert.ok(catalog.config.mcp.servers['ontology-local']);});
test('Installer is idempotent, preserves other configs and instructions, refuses conflicts before writes',async t=>{const e=await fixture(t);writeFileSync(join(e.repo,'opencode.json'),JSON.stringify({model:'keep',mcp:{servers:{other:{type:'local',command:['other']}}}}));writeFileSync(join(e.repo,'AGENTS.md'),'原有规则');const installer=join(e.root,'install.mjs');writeFileSync(installer,agentMcpInstaller(e.p,e.url));const run=()=>exec(process.execPath,[installer,e.repo],{cwd:tmpdir()});await run();const reorder=JSON.parse(readFileSync(join(e.repo,'opencode.json')));reorder.mcp.servers['ontology-local']=Object.fromEntries(Object.entries(reorder.mcp.servers['ontology-local']).reverse());writeFileSync(join(e.repo,'opencode.json'),JSON.stringify(reorder));await run();const config=JSON.parse(readFileSync(join(e.repo,'opencode.json')));assert.equal(config.model,'keep');assert.equal(config.mcp.servers['ontology-local'].codemode,false);assert.ok(config.mcp.servers.other);assert.equal(readFileSync(join(e.repo,'AGENTS.md'),'utf8').split('ontology-mcp:start').length,2);const protocol=rpc(t,join(e.repo,'.opencode/ontology-tools/server.mjs'),e.config);assert.equal((await protocol.request('tools/list',{})).error.code,-32002);assert.ok((await protocol.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}})).result.capabilities.tools);protocol.send({jsonrpc:'2.0',method:'notifications/initialized'});assert.equal((await protocol.request('tools/list',{})).result.tools.length,1);const d=await protocol.request('tools/call',{name:'project_describe',arguments:{}});assert.equal(d.result.structuredContent.data.project.id,e.p.id);assert.equal(d.result.isError,false);assert.equal((await protocol.request('tools/call',{name:'project_describe',arguments:{extra:1}})).result.isError,true);protocol.child.stdin.write('not json\n');assert.ok((await protocol.request('ping',{})).result);assert.equal((await protocol.request('made-up',{})).error.code,-32601);assert.ok(!protocol.stderr().includes(e.repo));const tool=join(e.repo,'.opencode/ontology-tools/server.mjs');writeFileSync(tool,'custom');await assert.rejects(run,/已有不同工具文件/);assert.equal(readFileSync(tool,'utf8'),'custom');});
test('JSONC and symlink conflicts leave project files unchanged',async t=>{const e=await fixture(t),installer=join(e.root,'install.mjs');writeFileSync(installer,agentMcpInstaller(e.p,e.url));writeFileSync(join(e.repo,'opencode.jsonc'),'{ /* keep */ }');await assert.rejects(()=>exec(process.execPath,[installer,e.repo]),/opencode.jsonc/);assert.equal(readFileSync(join(e.repo,'opencode.jsonc'),'utf8'),'{ /* keep */ }');await exec(process.execPath,[installer,e.repo,'--prepare-only']);assert.equal(readFileSync(join(e.repo,'opencode.jsonc'),'utf8'),'{ /* keep */ }');assert.ok(readFileSync(join(e.repo,'.opencode/ontology-tools/server.mjs'),'utf8').includes('ProjectTools'));rmSync(join(e.repo,'.opencode'),{recursive:true,force:true});rmSync(join(e.repo,'opencode.jsonc'));mkdirSync(join(e.root,'outside'));symlinkSync(join(e.root,'outside'),join(e.repo,'.opencode'));await assert.rejects(()=>exec(process.execPath,[installer,e.repo]),/符号链接/)});
test('Unreachable service and cancellation produce actionable tool errors without fallback shell',async t=>{const e=await fixture(t),offline=new ProjectTools(e.config,{fetchImpl:async()=>{throw Error('offline')}});const r=await offline.call('project_describe');assert.equal(r.error.code,'PLATFORM_UNAVAILABLE');assert.equal(r.error.retryable,true);const controller=new AbortController();controller.abort();const cancelled=await e.client.call('project_describe',{},controller.signal);assert.equal(cancelled.error.code,'CANCELLED');assert.equal(cancelled.error.retryable,false);const wrong=JSON.parse(readFileSync(e.config));wrong.projectId='repo_'+'0'.repeat(16);writeFileSync(e.config,JSON.stringify(wrong));assert.equal((await new ProjectTools(e.config).call('project_describe')).ok,false)});

test('Baseline scope and snapshot mismatch are checked before semantic calls; response interruption is recoverable',async t=>{const e=await fixture(t),seen=[],binding={project:{id:e.p.id,name:'test'},snapshot:{id:'s'},codeGraphs:[],baselines:[{id:'baseline',snapshot_id:'s',state:'published'}]};const c=new ProjectTools(e.config,{fetchImpl:async(url,options)=>{seen.push(String(url));return new Response(JSON.stringify(String(url).includes('/agent/project?')?binding:{results:[],baseline:'baseline'}),{status:200})}});assert.equal((await c.call('ontology_search',{baseline:'baseline',query:'支付'})).ok,true);assert.ok(seen.at(-1).includes('snapshot=s&baseline=baseline'));const before=seen.length;assert.equal((await c.call('ontology_search',{snapshot:'wrong',baseline:'baseline',query:'支付'})).error.code,'INVALID_ARGUMENT');assert.equal(seen.length,before+1);const stream=new ProjectTools(e.config,{fetchImpl:async()=>({ok:true,headers:new Headers(),body:new ReadableStream({start(c){c.error(Error('connection reset'))}})})});assert.equal((await stream.call('project_describe')).error.code,'PLATFORM_UNAVAILABLE');const timeout=new ProjectTools(e.config,{timeoutMs:10,fetchImpl:async(u,o)=>new Promise((resolve,reject)=>{o.signal.addEventListener('abort',()=>reject(Error('timeout')),{once:true});setTimeout(()=>reject(Error('test fallback')),50)})});const r=await timeout.call('project_describe');assert.equal(r.error.code,'PLATFORM_UNAVAILABLE');assert.equal(r.error.retryable,true)});

test('Reverse lookup binds both versions and honours rejected evidence, even on exported packets',async t=>{
  const e=await fixture(t),codeSnapshot=await build(e),{sid:snapshot,n}=await ontology(e);
  const nodeId=n.id,call=(name,args)=>e.client.call(name,{snapshot,codeSnapshot,...args});
  const before=await call('code_symbol',{nodeId});
  assert.ok(before.data.mappings.some(m=>m.modelId==='account'));
  assert.equal((await call('code_symbol',{nodeId,snapshot:'unrelated'})).ok,false);
  const foreignBundle=e.url+'/api/projects/'+e.p.id+'/agent/bundle?'+new URLSearchParams({snapshot,codeSnapshot,baseline:'unknown'});
  assert.equal((await fetch(foreignBundle)).status,400);
  const current=e.app.store.project(e.p.id);
  e.app.codegraph.decideLink(current,{ontologySnapshot:snapshot,codeSnapshot,nodeId,modelId:'account',status:'rejected',reason:'test'});
  assert.equal((await call('code_symbol',{nodeId})).data.mappings.some(m=>m.modelId==='account'),false);
  const combined=await call('development_context',{ids:['account'],requirement:'test'});
  assert.equal(combined.data.mappings.length,0);
  assert.equal(combined.data.code.nodes.length,0);
});

test('Context tools resolve without IDs over stdio, preserve pins and keep source opt-in',async t=>{
  const e=await fixture(t),codeSnapshot=await build(e),{sid:snapshot,n}=await ontology(e);
  const protocol=rpc(t,resolve('skills/ontology-context-init/mcp/server.mjs'),e.config);
  await protocol.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}});
  protocol.send({jsonrpc:'2.0',method:'notifications/initialized'});
  const invoke=async(name,args)=>{
    const r=await protocol.request('tools/call',{name,arguments:args});
    assert.equal(r.result.isError,false,JSON.stringify(r));
    return r.result.structuredContent;
  };
  const requirement=n.name;
  const l0=await invoke('context_resolve',{requirement,level:'L0'});
  assert.ok(l0.data.candidates.some(n=>n.id==='account'));
  assert.equal(l0.data.code,undefined);
  const {data,traceId}=await invoke('context_resolve',{requirement});
  assert.equal(data.manifest.snapshot,snapshot);
  assert.equal(data.manifest.codeSnapshot,codeSnapshot);
  assert.equal(data.manifest.sourceIncluded,false);
  assert.equal(data.code.sources,undefined);
  assert.ok(data.mappings.some(l=>l.nodeId===n.id));
  assert.equal(data.manifest.estimatedTokens,Math.ceil(Buffer.byteLength(JSON.stringify(data))/2.5));
  assert.ok(data.evidence[data.mappings[0].evidenceRef].sha256);
  const binding={ids:['account'],snapshot,codeSnapshot};
  const l2=await invoke('context_expand',{...binding,includeSource:true,budgetTokens:8000});
  assert.equal(l2.data.manifest.level,'L2');
  assert.ok(l2.data.code.sources[0].code);
  const impact=await invoke('context_impact',binding);
  assert.equal(impact.data.code.direction,'in');
  assert.equal(impact.data.code.sources,undefined);
  const history=await (await fetch(e.url+'/api/projects/'+e.p.id+'/context/history')).json();
  assert.ok(history.rows.some(r=>r.id===traceId));
  assert.ok(!JSON.stringify(history).includes(requirement));
  assert.equal((await e.client.call('context_expand',{ids:['account']})).ok,false);
  assert.equal((await e.client.call('context_resolve',{requirement,codeSnapshot:'a'.repeat(16)})).ok,false);
  assert.equal((await e.client.call('context_resolve',{requirement,includeSource:true})).ok,false);
});

test('Context settings, evaluation and negative queries are isolated by project and snapshot',async t=>{
  const e=await fixture(t);await build(e);const {sid:snapshot,n}=await ontology(e);
  const base='/api/projects/'+e.p.id+'/context/';
  const request=async(path,value,method='POST')=>{
    const response=await fetch(e.url+path,{method,body:JSON.stringify(value)});
    return {status:response.status,...await response.json()};
  };
  const cfg={budgetTokens:2400,stage:'analysis',topK:1,useCode:false};
  assert.equal((await request('/api/context/settings',{...cfg,topK:0},'PUT')).status,400);
  assert.equal((await request('/api/context/settings',cfg,'PUT')).status,200);
  const opts={requirement:n.name,snapshot};
  const result=await request(base+'resolve',opts);
  assert.equal(result.packet.manifest.stage,cfg.stage);
  assert.equal(result.packet.manifest.budgetTokens,cfg.budgetTokens);
  assert.equal(result.packet.code,undefined);
  assert.equal(result.candidates.length,1);
  const ev=await request(base+'evaluate',{...opts,expectedIds:['account']});
  assert.equal(ev.trace.evaluation.coverage,1);
  assert.equal(ev.trace.evaluation.recall5,1);
  assert.deepEqual(ev.packet,result.packet);
  const miss=await request(base+'evaluate',{...opts,requirement:'xyz_unrelated_9073',expectedIds:['account']});
  assert.equal(miss.packet.manifest.status,'no_match');
  assert.equal(miss.trace.evaluation.reciprocalRank,0);
  assert.equal(miss.trace.evaluation.coverage,0);
  for(const invalid of [{stage:'invalid'},{ids:['missing']},{ids:[]},{budgetTokens:99},{snapshot:'unrelated'},{useCode:false,materialId:'foreign'}])
    assert.equal((await request(base+'resolve',{...opts,...invalid})).status,400);
  const other=e.app.store.createProject('second',e.root,'local',null,'seven');
  assert.equal((await request('/api/projects/'+other.id+'/context/resolve',opts)).status,400);
  const history=await (await fetch(e.url+'/api/projects/'+other.id+'/context/history')).json();
  assert.equal(history.rows.length,1);
  assert.equal(history.rows[0].status,'error');
  assert.ok(!JSON.stringify(history).includes(snapshot));
});

test('Studio v1 status, compact tools, pinned context and project isolation',async t=>{
  const e=await fixture(t),code=await build(e),{sid,n}=await ontology(e);
  const path=e.url+'/api/v1/projects/'+e.p.id;
  const get=async suffix=>(await fetch(path+suffix)).json();
  const state=await get('/status');
  assert.equal(state.snapshot,sid);
  assert.equal(state.versions[0].codeSnapshot,code);
  const compact=await get('/agent/tools?scope=context');
  assert.equal(compact.tools.length,4);
  assert.deepEqual(compact.config.mcp.servers['ontology-local'].command.slice(-2),['--scope','context']);
  const installer=await (await fetch(e.url+compact.installUrl)).text();
  assert.match(installer,/'--scope','context'/);
  const post=(action,input,pathPrefix=path)=>fetch(pathPrefix+'/context/'+action,{method:'POST',body:JSON.stringify(input)});
  const r=await (await post('resolve',{requirement:n.name,pinnedIds:['account']})).json();
  assert.equal(r.schemaVersion,'1.0');
  assert.ok(r.packet.entities.some(x=>x.id==='account'));
  const args={contextRef:r.contextRef,ids:['account']};
  const drill=await (await post('expand',args)).json();
  assert.equal(drill.packet.manifest.codeSnapshot,code);
  assert.equal(drill.packet.manifest.snapshot,sid);
  assert.equal((await post('impact',args)).status,200);
  assert.equal((await post('expand',{...args,baseline:'other'})).status,409);
  assert.equal((await post('expand',{...args,contextRef:'expired'})).status,409);
  const foreign=e.app.store.createProject('Other','/other','local',null,'seven');
  assert.equal((await post('expand',args,e.url+'/api/v1/projects/'+foreign.id)).status,409);
  assert.equal((await post('resolve',{requirement:n.name,pinnedIds:['unknown']})).status,400);
});

test('Studio dual build schedules CodeGraph only after successful local modeling',async t=>{
  const e=await fixture(t);
  const endpoint=e.url+'/api/v1/projects/'+e.p.id;
  const start=await fetch(endpoint+'/build',{method:'POST'});
  assert.equal(start.status,202);
  const {id}=await start.json();
  await e.app.runner.pending;
  await e.app.codegraph.pending;
  const job=e.app.store.job(id);
  assert.equal(job.status,'completed',job.error);
  const status=await (await fetch(endpoint+'/status')).json();
  assert.ok(status.snapshot);
  assert.equal(status.versions.length,1);
  assert.equal(status.status,'draft');
});
