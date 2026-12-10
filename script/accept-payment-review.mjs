import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {paymentFixture} from './payment-review-fixture.mjs';

export async function acceptPaymentReview(env){
 const request=async(path,body)=>{const r=await fetch(env.origin+env.base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()}},prefix='/workbench/review';
 const create=await request(prefix+'/scopes',{expectedSnapshot:env.snapshot,name:'TEST ONLY · 支付清算范围验收',purpose:'隔离数据库功能验收；只核验清算及必要依赖，不替用户批准真实知识',intent:'current_state',rootIds:env.rootIds,requiredModels:['M1','M2','M3','M6','MI','MM']});assert.equal(create.status,200,JSON.stringify(create.data));const id=create.data.id,path=prefix+'/scopes/'+id;let view=(await request(path)).data;
 assert.equal(view.scope.payload.missing.length,0);assert.equal(view.summary.definitions,10);assert.ok(view.scope.payload.boundary.length>0);assert.equal((await request(path+'/publish',{expectedVersion:view.scope.payload.version})).status,400);
 const omitted=[];
 for(const item of view.items.filter(i=>i.type==='assertion'&&!i.evidenceValid&&!i.mandatory)){omitted.push(item.id);const r=await request(path+'/decisions',{expectedVersion:view.scope.payload.version,status:'rejected',reason:'隔离验收：此解析候选未提供直接证据，保留原图，但不纳入本局部基线',items:[{type:item.type,id:item.id,digest:item.digest}]});assert.equal(r.status,200,JSON.stringify(r.data));view=r.data}
 const bad=view.items.filter(i=>i.type!=='boundary'&&!i.evidenceValid&&i.status!=='rejected');assert.deepEqual(bad,[],JSON.stringify(bad.map(i=>i.label)));
 while(view.items.some(i=>i.status==='pending')){const items=view.items.filter(i=>i.status==='pending').slice(0,100).map(i=>({type:i.type,id:i.id,digest:i.digest}));const r=await request(path+'/decisions',{expectedVersion:view.scope.payload.version,status:'confirmed',reason:'仅隔离功能验收：快照来源已校验，测试性确认本范围定义、关系与边界；不批准生产项目或范围外实现',items});assert.equal(r.status,200,JSON.stringify(r.data));view=r.data}
 assert.deepEqual(view.blockers,[]);const submitted=await request(path+'/submit',{expectedVersion:view.scope.payload.version});assert.equal(submitted.status,200);const release=await request(path+'/publish',{expectedVersion:submitted.data.scope.payload.version});assert.equal(release.status,200,JSON.stringify(release.data));const baseline=release.data.baselineId;
 const packet=await request('/coding-context?baseline='+baseline,{ids:['primary:payment_PaymentOrderController_settle'],requirement:'验收：支付清算超时安全重试'});assert.equal(packet.status,200);assert.equal(packet.data.manifest.knowledgeScope.partial,true);assert.equal(packet.data.manifest.knowledgeScope.projectComplete,false);assert.equal(packet.data.manifest.baseline.id,baseline);assert.ok(!packet.data.entities.some(n=>(n.id||'').includes('loan_')));assert.ok(packet.data.manifest.knowledgeScope.excludedAssertions.length===omitted.length);
 const outside=await request('/coding-context?baseline='+baseline,{ids:['primary:loan_LoanController_create'],requirement:'不能查询范围外定义'});assert.equal(outside.status,400);assert.equal(env.app.store.one('SELECT count(*) n FROM reviews').n,0);assert.equal(env.app.store.one('SELECT count(*) n FROM semantic_reviews').n,0);assert.equal(env.app.store.project(env.project.id).active_snapshot,env.snapshot);
 return {result:'passed',kind:'隔离数据上的平台功能验收，非业务语义批准或运行验证',sourceSnapshot:env.sourceSnapshot,scopeId:id,definitionCount:view.summary.definitions,assertionCount:view.summary.assertions,publishedAssertionCount:view.summary.assertions-omitted.length,excludedUnprovenAssertions:omitted.length,boundaryCount:view.scope.payload.boundary.length,baselineId:baseline,codingContextScoped:true,outsideModelRejected:true,globalReviewsUnchanged:true,productionBusinessDecisions:0,externalModelCalls:0};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const env=await paymentFixture();try{const report=await acceptPaymentReview(env);const directory=resolve('.runtime/acceptance');mkdirSync(directory,{recursive:true});const file=directory+'/payment-review-'+new Date().toISOString().replaceAll(/[:.]/g,'-')+'.json';writeFileSync(file,JSON.stringify(report,null,2));console.log(JSON.stringify({...report,report:file},null,2))}finally{await env.close()}
}
