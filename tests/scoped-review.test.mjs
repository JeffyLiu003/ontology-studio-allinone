import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createStudio} from '../server/index.mjs';
import {expandScope,knowledgeOf} from '../server/knowledge-governance.mjs';

async function setup(t){
 const root=mkdtempSync(join(tmpdir(),'ontology-scope-')),app=createStudio({runtime:join(root,'runtime'),noSeed:true});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true})});
 const p=app.store.createProject('TEST ONLY 支付清算',root,'local',null,'eleven'),job=app.store.createJob(p.id);app.store.run("UPDATE jobs SET status='completed' WHERE id=?",job.id);
 const dir=join(root,'runtime','runs',job.id),artifacts=join(dir,'artifacts'),source=join(dir,'source');mkdirSync(artifacts,{recursive:true});mkdirSync(source);
 const code='class Payment {\n void settle() {}\n}\n',sha=createHash('sha256').update(code).digest('hex'),proof={path:'Payment.java',line:2,sha256:sha};writeFileSync(join(source,'Payment.java'),code);writeFileSync(join(artifacts,'source-map.json'),JSON.stringify({'Payment.java':'Payment.java'}));
 const node=(id,model,label,fields={})=>({id,model,label,name:label,evidence:[proof],sourceKind:'code',context:'payment',...fields});
 const data={nodes:[node('O','M1','支付指令',{alias:'PaymentOrder',attributes:[{name:'status',type:'String'}],lifecycle:['ACCEPTED','SETTLED']}),node('R','M3','支付清算过账条件',{expression:"status == 'ACCEPTED'"}),node('B','M2','清算支付指令',{ownerEntity:'O',behaviorType:'COMMAND',appliedRules:['R'],syncTriggers:[{behaviorRef:'X'}]}),node('I','MI','清算接口',{behaviorRef:'B'}),node('M','MM','支付映射',{objectRef:'O',tableMappings:[]}),node('F','M6','清算流程',{businessObjectRefs:['O'],activities:[{behaviorRef:'B'}]}),node('X','M2','下游过账',{ownerEntity:'Q',behaviorType:'COMMAND',appliedRules:[]}),node('Q','M1','过账批次',{attributes:[]}),node('U','M3','范围外规则'),node('D','M1','PaymentOrder',{sourceKind:'document',alias:'PaymentOrder',evidence:[{...proof,path:'requirements/target.md'}],attributes:[]})],edges:[{source:'O',target:'R',label:'无证据候选关系',evidence:[]},{source:'U',target:'B',label:'待核验影响',evidence:[]}],contexts:{},models:{},manifest:{modeling_method:'eleven',validation:[],modelDecisions:{M4:{status:'to_model',reason:'全项目场景尚待建模'}}},counts:{}};
 writeFileSync(join(source,'target.md'),'业务对象：PaymentOrder\n');const targetSha=createHash('sha256').update('业务对象：PaymentOrder\n').digest('hex');data.nodes.find(n=>n.id==='D').evidence=[{path:'requirements/target.md',line:1,sha256:targetSha}];writeFileSync(join(artifacts,'source-map.json'),JSON.stringify({'Payment.java':'Payment.java','target.md':'requirements/target.md'}));
 const snapshot=app.store.snapshot(p.id,join(artifacts,'ontology-data.json'),data,'analysis',job.id),base='/projects/'+p.id,api=async(path,body,method=body?'POST':'GET')=>{const r=await fetch('http://127.0.0.1:'+app.server.address().port+'/api'+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()}},rc=(path,body,method)=>api(base+'/workbench/review'+path,body,method);
 return {root,app,p,job,dir,artifacts,source,snapshot,base,api,rc,data};
}
async function create(env,extra={}){const r=await env.rc('/scopes',{expectedSnapshot:env.snapshot,name:'支付清算局部基线',purpose:'只确认清算及必要依赖；不批准全项目',intent:'current_state',rootIds:['I','M','F'],requiredModels:['M1','M2','M3','MI','MM','M6'],...extra});assert.equal(r.status,200,JSON.stringify(r.data));return r.data.id}
async function get(env,id){const r=await env.rc('/scopes/'+id);assert.equal(r.status,200,JSON.stringify(r.data));return r.data}
async function decideAll(env,id){let view=await get(env,id);for(const i of view.items.filter(i=>i.type==='assertion'&&!i.evidenceValid&&!i.mandatory)){const r=await env.rc('/scopes/'+id+'/decisions',{expectedVersion:view.scope.payload.version,status:'rejected',reason:'测试核验：没有证据的非必要关系不纳入本基线',items:[{type:i.type,id:i.id,digest:i.digest}]});assert.equal(r.status,200,JSON.stringify(r.data));view=r.data;}
 for(let n=0;n<20;n++){view=await get(env,id);const remaining=view.items.filter(i=>i.status==='pending');if(!remaining.length)break;const r=await env.rc('/scopes/'+id+'/decisions',{expectedVersion:view.scope.payload.version,status:'confirmed',reason:'仅测试数据：已逐项核对支付清算的定义、关系和来源，边界不代表全项目确认',items:remaining.slice(0,100).map(i=>({type:i.type,id:i.id,digest:i.digest}))});assert.equal(r.status,200,JSON.stringify(r.data));}
 return get(env,id);
}

test('Scope closure includes explicit downstream dependencies and preserves outside boundaries and missing refs',()=>{
 const data={nodes:[{id:'B',model:'M2',ownerEntity:'O',syncTriggers:[{behaviorRef:'X'}]},{id:'O',model:'M1',attributes:[{targetAggregate:'Q'}]},{id:'Q',model:'M1'},{id:'X',model:'M2',ownerEntity:'missing'},{id:'Z',model:'M3'}]};const s=expandScope(data,['B']);assert.deepEqual(new Set(s.definitionIds),new Set(['B','O','Q','X']));assert.equal(s.missing[0].target,'missing');assert.throws(()=>expandScope(data,['unknown']));
});

test('Payment scope can be reviewed in batches and published without approving unrelated project knowledge',async t=>{
 const e=await setup(t),id=await create(e),first=await get(e,id);assert.ok(first.scope.payload.definitionIds.includes('X'));assert.ok(first.scope.payload.definitionIds.includes('Q'));assert.ok(!first.scope.payload.definitionIds.includes('U'));assert.ok(first.scope.payload.boundary.some(b=>b.subject==='U'));assert.ok(first.groups.some(g=>g.candidates.some(c=>c.id==='D'&&!c.inScope)));assert.equal((await e.rc('/scopes/'+id+'/publish',{expectedVersion:1})).status,400);
 let view=await decideAll(e,id);assert.equal(view.blockers.length,0,JSON.stringify(view.blockers));const staleVersion=view.scope.payload.version;
 const submit=await e.rc('/scopes/'+id+'/submit',{expectedVersion:staleVersion});assert.equal(submit.status,200);assert.equal((await e.rc('/scopes/'+id+'/publish',{expectedVersion:staleVersion})).status,409);
 const released=await e.rc('/scopes/'+id+'/publish',{expectedVersion:submit.data.scope.payload.version});assert.equal(released.status,200,JSON.stringify(released.data));const bid=released.data.baselineId,exported=await e.api(e.base+'/workbench/baselines/'+bid+'/export');assert.equal(exported.status,200);assert.equal(exported.data.nodes.some(n=>n.id==='U'||n.id==='D'),false);assert.equal(exported.data.manifest.knowledgeScope.partial,true);assert.equal(exported.data.manifest.complete,false);assert.ok(exported.data.semantic.assertions.every(a=>a.reviewStatus==='confirmed'));assert.equal(e.app.store.one('SELECT count(*) n FROM reviews').n,0);assert.equal(e.app.store.one('SELECT count(*) n FROM semantic_reviews').n,0);assert.equal(e.app.store.project(e.p.id).active_snapshot,e.snapshot);
 const search=await e.api(e.base+'/agent/search?baseline='+bid,{query:'范围外规则'});assert.equal(search.data.total,0);assert.equal(search.data.knowledgeScope.projectComplete,false);const context=await e.api(e.base+'/coding-context?baseline='+bid,{ids:['B'],requirement:'核对局部清算基线'});assert.equal(context.status,200);assert.equal(context.data.manifest.knowledgeScope.id,id);assert.equal((await e.api(e.base+'/coding-context?baseline='+bid,{ids:['U'],requirement:'越界'})).status,400);assert.equal((await e.api('/jobs/'+e.job.id,undefined,'DELETE')).status,409);
 const scoped=await e.api(e.base+'/context/resolve',{baseline:bid,requirement:'清算',ids:['B']});
 assert.equal(scoped.status,200,JSON.stringify(scoped.data));
 assert.equal(scoped.data.packet.manifest.baseline,bid);
 assert.equal(scoped.data.packet.manifest.partial,true);
 assert.ok(!scoped.data.candidates.some(n=>n.id==='U'||n.id==='D'));
 assert.equal((await e.api(e.base+'/context/expand',{baseline:bid,ids:['U']})).status,400);
 assert.equal((await e.api(e.base+'/context/expand',{baseline:bid,ids:['B'],includeSource:true})).status,400);
 assert.equal((await e.api(e.base+'/context/resolve',{baseline:bid,snapshot:'other',requirement:'清算'})).status,409);
 const original=JSON.stringify(exported.data);const revision=await e.api(e.base+'/workbench/edit',{expectedSnapshot:e.snapshot,id:'B',changes:{description:'后续草稿'}},'PUT');assert.equal(revision.status,200);assert.equal(JSON.stringify((await e.api(e.base+'/workbench/baselines/'+bid+'/export')).data),original);assert.equal((await e.rc('/scopes/'+id+'/decisions',{expectedVersion:submit.data.scope.payload.version,items:[],status:'confirmed',reason:'不能修改已发布范围'})).status,409);
});

test('Knowledge usage remains independent of origin and changing usage invalidates previous scope confirmations',async t=>{
 const e=await setup(t),id=await create(e);let v=await decideAll(e,id);const revision=v.items.find(i=>i.id==='R').node.knowledge.revision;
 const changed=await e.rc('/annotations',{expectedSnapshot:e.snapshot,nodeId:'R',usage:'target_requirement',reason:'测试：该定义应作为目标要求，保留代码来源',expectedRevision:revision},'PUT');assert.equal(changed.status,200);v=await get(e,id);const rule=v.items.find(i=>i.id==='R');assert.equal(rule.node.knowledge.origin,'code');assert.equal(rule.node.knowledge.usage,'target_requirement');assert.equal(rule.status,'pending');assert.equal(rule.staleDecision,true);assert.ok(v.blockers.some(b=>b.code==='USAGE_MISMATCH'));assert.equal((await e.rc('/annotations',{expectedSnapshot:e.snapshot,nodeId:'R',usage:'current_implementation',reason:'旧修订不能覆盖',expectedRevision:revision},'PUT')).status,409);
 assert.equal(knowledgeOf({sourceKind:'document',evidence:[{path:'material/legacy/history.md'}]}).usage,'historical_reference');assert.equal(knowledgeOf({sourceKind:'document',evidence:[{path:'material/requirements/new.md'}]}).usage,'target_requirement');assert.equal(knowledgeOf({aiAnalysis:'run',evidence:[]}).usage,'unclassified');
});

test('Scoped decisions require valid evidence, exact item digests and independent relation and boundary confirmation',async t=>{
 const e=await setup(t),id=await create(e);let v=await get(e,id),item=v.items.find(i=>i.type==='definition');assert.equal((await e.rc('/scopes/'+id+'/decisions',{expectedVersion:v.scope.payload.version,status:'confirmed',reason:'错误摘要',items:[{type:item.type,id:item.id,digest:'forged'}]})).status,409);
 const confirmed=await e.rc('/scopes/'+id+'/decisions',{expectedVersion:v.scope.payload.version,status:'confirmed',reason:'仅确认定义',items:v.items.filter(i=>i.type==='definition').map(i=>({type:i.type,id:i.id,digest:i.digest}))});assert.equal(confirmed.status,200);v=confirmed.data;assert.ok(v.items.filter(i=>i.type==='assertion').every(i=>i.status==='pending'));assert.ok(v.blockers.some(b=>b.code==='BOUNDARY_REVIEW'));assert.equal((await e.rc('/scopes/'+id+'/decisions',{expectedVersion:v.scope.payload.version,status:'confirmed',reason:'',items:[{type:item.type,id:item.id,digest:item.digest}]})).status,400);
 const required=v.items.find(i=>i.type==='assertion'&&i.mandatory);assert.equal((await e.rc('/scopes/'+id+'/decisions',{expectedVersion:v.scope.payload.version,status:'rejected',reason:'不能排除必要关系',items:[{type:required.type,id:required.id,digest:required.digest}]})).status,400);
 writeFileSync(join(e.source,'Payment.java'),'changed');v=await get(e,id);assert.ok(v.items.filter(i=>i.type==='definition').some(i=>!i.evidenceValid));assert.ok(v.blockers.some(b=>b.code==='EVIDENCE_INVALID'));
});

test('Alias governance preserves separate definitions and unresolved conflicts block scoped publication',async t=>{
 const e=await setup(t),id=await create(e,{rootIds:['O','D'],intent:'mixed',requiredModels:['M1']});let v=await decideAll(e,id);assert.ok(v.blockers.some(b=>b.code==='DUPLICATE_UNRESOLVED'));
 const link=await e.rc('/links',{expectedSnapshot:e.snapshot,sourceId:'O',targetId:'D',relation:'conflicts',status:'confirmed',resolution:'pending',reason:'测试：实现与目标仍有差异'});assert.equal(link.status,200);v=await get(e,id);assert.ok(v.blockers.some(b=>b.code==='CONFLICT_UNRESOLVED'));assert.equal(v.items.find(i=>i.type==='boundary').status,'pending');const data=(await e.api(e.base+'/data')).data;assert.equal(data.nodes.filter(n=>['O','D'].includes(n.id)).length,2);assert.equal(data.nodes.find(n=>n.id==='D').knowledge.origin,'document');assert.equal((await e.rc('/links',{expectedSnapshot:e.snapshot,sourceId:'O',targetId:'B',relation:'same_concept',status:'confirmed',reason:'类型不同'})).status,400);const resolution=await e.rc('/links',{expectedSnapshot:e.snapshot,sourceId:'O',targetId:'D',relation:'conflicts',status:'confirmed',resolution:'current_vs_target',reason:'测试核验：当前实现与目标要求分别保留'});assert.equal(resolution.status,200);v=await decideAll(e,id);assert.equal(v.blockers.length,0,JSON.stringify(v.blockers));assert.ok(v.links.some(l=>l.status==='superseded'));const submitted=await e.rc('/scopes/'+id+'/submit',{expectedVersion:v.scope.payload.version});const published=await e.rc('/scopes/'+id+'/publish',{expectedVersion:submitted.data.scope.payload.version});assert.equal(published.status,200,JSON.stringify(published.data));
});

test('Old snapshots and foreign projects cannot approve or publish an unrelated review scope',async t=>{
 const e=await setup(t),id=await create(e),other=e.app.store.createProject('另一项目',e.root,'local',null,'eleven');assert.equal((await e.api('/projects/'+other.id+'/workbench/review/scopes/'+id)).status,404);assert.equal((await e.rc('/scopes',{expectedSnapshot:e.snapshot,name:'错误引用',intent:'current_state',rootIds:['not-here']})).status,400);
 const revision=await e.api(e.base+'/workbench/edit',{expectedSnapshot:e.snapshot,id:'R',changes:{description:'有新版本'}},'PUT');assert.equal(revision.status,200);const view=await get(e,id);assert.equal(view.stale,true);assert.ok(view.blockers.some(b=>b.code==='STALE_SCOPE'));assert.equal((await e.rc('/scopes/'+id+'/submit',{expectedVersion:view.scope.payload.version})).status,409);assert.equal((await e.rc('/annotations',{expectedSnapshot:e.snapshot,nodeId:'R',usage:'current_implementation',reason:'旧版本不可写',expectedRevision:0},'PUT')).status,409);
});
