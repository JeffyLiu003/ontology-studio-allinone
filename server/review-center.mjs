import {readFileSync,existsSync,realpathSync} from 'node:fs';
import {dirname,join,resolve,sep} from 'node:path';
import {uid} from './store.mjs';
import {semanticModel} from './semantic.mjs';
import {MODEL_FILES,validateModels} from './model-validation.mjs';
import {USAGES,LINK_TYPES,digest,expandScope,equivalentCandidates} from './knowledge-governance.mjs';

const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const parsed=r=>r?{...r,payload:JSON.parse(r.payload)}:null;
const reason=v=>typeof v==='string'?v.trim().slice(0,3000):'';
export class ReviewCenter {
 constructor(workbench){this.w=workbench;this.store=workbench.store;this.store.db.exec(`
 CREATE TABLE IF NOT EXISTS knowledge_annotations(snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,node_id TEXT NOT NULL,usage TEXT NOT NULL,reason TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(snapshot_id,node_id));
 CREATE TABLE IF NOT EXISTS knowledge_links(id TEXT PRIMARY KEY,snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,source_id TEXT NOT NULL,target_id TEXT NOT NULL,relation TEXT NOT NULL,status TEXT NOT NULL,resolution TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS scope_decisions(scope_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,item_type TEXT NOT NULL,item_id TEXT NOT NULL,status TEXT NOT NULL,note TEXT NOT NULL,item_digest TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(scope_id,item_type,item_id));
 `)}
 current(p,snapshot){if(!snapshot||this.store.project(p.id)?.active_snapshot!==snapshot)fail('项目已有新快照，请刷新并重新核验评审范围',409);if(this.store.one("SELECT id FROM jobs WHERE project_id=? AND status IN ('running','queued')",p.id))fail('请等待项目分析任务结束',409)}
 scope(p,id){const row=parsed(this.store.one("SELECT * FROM records WHERE id=? AND project_id=? AND kind='review_scope'",id,p.id));if(!row)fail('评审范围不存在',404);return row}
 links(snapshot){return this.store.all('SELECT * FROM knowledge_links WHERE snapshot_id=? ORDER BY created_at,rowid',snapshot)}
 list(p){return this.store.all("SELECT * FROM records WHERE project_id=? AND kind='review_scope' ORDER BY created_at DESC,rowid DESC",p.id).map(parsed).map(r=>({...r,stale:r.snapshot_id!==p.active_snapshot}))}
 audit(p,snapshot,action,payload){return this.w.record(p,'governance_event',snapshot,'recorded',{action,...payload})}
 transaction(fn){this.store.db.exec('BEGIN IMMEDIATE');try{const v=fn();this.store.db.exec('COMMIT');return v}catch(e){this.store.db.exec('ROLLBACK');throw e}}
 saveScope(scope){this.store.run('UPDATE records SET state=?,payload=? WHERE id=?',scope.state,JSON.stringify(scope.payload),scope.id)}
 writable(p,scope,input){this.current(p,scope.snapshot_id);if(scope.state==='published')fail('此范围已发布，请新建范围评审后续版本',409);if(input.expectedVersion!==scope.payload.version)fail('评审范围已更新，请刷新后重试',409)}
 proofChecker(snapshot){
  const dir=dirname(this.w.snapshot({id:snapshot.project_id},snapshot.id).filename),root=resolve(dirname(dir),'source');let mapping={};try{mapping=JSON.parse(readFileSync(join(dir,'source-map.json'),'utf8'))}catch{}
  const paths=new Map(Object.entries(mapping).map(([key,value])=>[value,key])),cached=new Map();
  return ev=>{if(!ev?.path||!Number.isInteger(ev.line)||ev.line<1||!/^[a-f0-9]{64}$/i.test(ev.sha256||''))return false;
   const path=resolve(root,paths.get(ev.path)||ev.path);if(!path.startsWith(root+sep))return false;
   if(!cached.has(path))try{if(!existsSync(path)||!realpathSync(path).startsWith(realpathSync(root)+sep))throw Error();const raw=readFileSync(path);cached.set(path,{hash:digestBytes(raw),lines:raw.toString('utf8').split('\n').length})}catch{cached.set(path,null)}
   const file=cached.get(path);return !!file&&file.hash===ev.sha256&&ev.line<=file.lines;
  };
 }
 preview(p,input){
  const data=this.w.data(p,input.snapshot||input.expectedSnapshot);const expanded=expandScope(data,input.rootIds);
  const selected=new Set(expanded.definitionIds),entities=new Set(data.semantic.entities.filter(n=>selected.has(n.id)||selected.has(n.owner)).map(n=>n.id));
  for(const a of data.semantic.assertions)if(selected.has(a.subject)&&data.semantic.entities.find(n=>n.id===a.object)?.type==='Implementation')entities.add(a.object);
  const assertions=data.semantic.assertions.filter(a=>entities.has(a.subject)&&entities.has(a.object));
  const mandatoryPairs=new Set(expanded.dependencies.map(r=>r.source+'|'+r.target));
  const boundary=data.semantic.assertions.filter(a=>entities.has(a.subject)!==entities.has(a.object)).map(a=>({id:a.id,subject:a.subject,predicate:a.predicate,object:a.object,kind:a.kind,notice:'范围外关联，不纳入本次确认；不代表已完成影响分析'}));
  return {...expanded,snapshotId:data.snapshot.id,definitionCount:selected.size,assertionCount:assertions.length,assertionIds:assertions.map(a=>a.id),mandatoryAssertionIds:assertions.filter(a=>mandatoryPairs.has(a.subject+'|'+a.object)).map(a=>a.id),entityIds:[...entities],boundary,duplicates:equivalentCandidates(data,selected),notice:'必要引用已递归纳入；入向及其他关联单列边界。局部基线不声明整个项目完整'};
 }
 aiAdvice(p,scope){
  const selected=new Set(scope.payload.definitionIds),items=[];
  for(const row of this.store.all("SELECT id,snapshot_id,payload FROM ai_runs WHERE project_id=? AND status='completed' ORDER BY created_at DESC LIMIT 15",p.id)){
   const payload=JSON.parse(row.payload);if(row.snapshot_id!==scope.snapshot_id&&payload.appliedSnapshot!==scope.snapshot_id)continue;
   for(const c of payload.candidates||[])if(payload.scope?.scopeIds?.some(id=>selected.has(id))||selected.has(c.targetNodeId)||selected.has('AI-'+row.id+'-'+c.id)||selected.has('primary:AI-'+row.id+'-'+c.id))items.push({runId:row.id,candidateId:c.id,targetNodeId:c.targetNodeId||'AI-'+row.id+'-'+c.id,label:c.label,description:c.description,resolution:c.resolution,decision:c.decision,evidence:c.evidence,notice:'模型建议，尚非本范围的人工处理结论'});
  }return items;
 }
 view(p,id){
  const scope=this.scope(p,id),data=this.w.data(p,scope.snapshot_id),payload=scope.payload,selected=new Set(payload.definitionIds),proof=this.proofChecker({id:scope.snapshot_id,project_id:p.id});
  const decisions=this.store.all('SELECT * FROM scope_decisions WHERE scope_id=?',id),byDecision=new Map(decisions.map(d=>[d.item_type+':'+d.item_id,d]));
  const wrap=item=>{const itemDigest=digest(item),decision=byDecision.get(item.type+':'+item.id),staleDecision=!!decision&&decision.item_digest!==itemDigest;return {...item,digest:itemDigest,status:decision&&!staleDecision?decision.status:'pending',note:decision?.note||'',staleDecision,updatedAt:decision?.updated_at||null}};
  const definitions=data.nodes.filter(n=>selected.has(n.id)).map(n=>wrap({type:'definition',id:n.id,label:n.label,model:n.model,node:n,evidence:n.evidence||[],evidenceValid:!!n.evidence?.length&&n.evidence.every(proof),recommendation:n.knowledge.usage==='unclassified'?'先核对用途，再决定是否确认':n.aiAnalysis?'核对模型建议及证据，不自动接受':n.knowledge.usage==='target_requirement'?'确认目标要求的适用范围，不作为已实现证明':'结合证据核对后处理；来源存在不等于业务解释正确'}));
  const assertions=data.semantic.assertions.filter(a=>payload.assertionIds.includes(a.id)).map(a=>wrap({type:'assertion',id:a.id,label:(data.semantic.entities.find(n=>n.id===a.subject)?.label||a.subject)+' → '+(data.semantic.relations[a.predicate]?.name||a.predicate)+' → '+(data.semantic.entities.find(n=>n.id===a.object)?.label||a.object),assertion:a,mandatory:payload.mandatoryAssertionIds.includes(a.id),evidence:a.evidence,evidenceValid:!!a.evidence.length&&a.evidence.every(proof),recommendation:a.predicate==='relatedTo'?'语义尚未分类；可暂缓，或说明理由后不纳入本基线':'分别核对关系与证据；节点确认不代替关系确认'}));
  const boundary=wrap({type:'boundary',id:'scope-boundary',label:'确认范围边界',boundary:payload.boundary,missing:payload.missing,requiredModels:payload.requiredModels,links:this.links(scope.snapshot_id).filter(l=>selected.has(l.source_id)||selected.has(l.target_id)),duplicates:equivalentCandidates(data,selected).filter(g=>g.candidates.some(n=>!n.inScope)),notice:'只确认本范围；范围外定义、计划事件及未验证的下游效果不被批准'});
  const items=[...definitions,...assertions,boundary],links=this.links(scope.snapshot_id),groups=equivalentCandidates(data,selected),blockers=[];
  for(const item of items){if(item.type==='boundary'){if(item.status!=='confirmed')blockers.push({code:'BOUNDARY_REVIEW',itemId:item.id,message:'需要确认范围边界与范围外候选'});continue}
   if(item.type==='assertion'&&item.status==='rejected'&&!item.mandatory)continue;
   if(item.status!=='confirmed')blockers.push({code:'ITEM_REVIEW',itemId:item.id,message:item.label+' 尚未确认'});
   if(!item.evidenceValid)blockers.push({code:'EVIDENCE_INVALID',itemId:item.id,message:item.label+' 缺少有效快照证据'});
   if(item.type==='definition'&&item.node.knowledge.usage==='unclassified')blockers.push({code:'USAGE_UNKNOWN',itemId:item.id,message:item.label+' 用途尚未核验'});
   if(item.type==='definition'&&payload.intent==='current_state'&&item.node.knowledge.usage!=='current_implementation')blockers.push({code:'USAGE_MISMATCH',itemId:item.id,message:'当前实现基线不能将目标要求或历史参考视为当前实现：'+item.label});
  }
  for(const missing of payload.missing)blockers.push({code:'MISSING_DEPENDENCY',itemId:missing.source,message:'必要引用未纳入：'+missing.target});
  if(payload.intent==='target_specification'&&!definitions.some(i=>payload.rootIds.includes(i.id)&&i.node.knowledge.usage==='target_requirement'))blockers.push({code:'TARGET_REQUIREMENT_MISSING',itemId:id,message:'目标规格基线至少需要一项已核验用途的目标要求作为初始定义'});
  for(const type of payload.requiredModels)if(!definitions.some(n=>n.model===type))blockers.push({code:'REQUIRED_MODEL_MISSING',itemId:type,message:'本范围要求的模型缺失：'+type});
  for(const issue of validateModels(data).issues)if(selected.has(issue.nodeId)||!issue.nodeId)blockers.push({code:issue.code,itemId:issue.nodeId,message:issue.message});
  for(const g of groups){const ids=g.candidates.filter(n=>n.inScope).map(n=>n.id);if(ids.length<2)continue;const covered=new Set([ids[0]]);let changed=true;while(changed){changed=false;for(const l of links.filter(l=>l.status==='confirmed'&&(l.relation!=='conflicts'||l.resolution!=='pending'))){if(ids.includes(l.source_id)&&ids.includes(l.target_id)&&(covered.has(l.source_id)||covered.has(l.target_id))){const prior=covered.size;covered.add(l.source_id);covered.add(l.target_id);changed||=covered.size>prior}}}if(ids.some(id=>!covered.has(id)))blockers.push({code:'DUPLICATE_UNRESOLVED',itemId:g.key,message:'同名/同义候选需要人工关联或记录差异结论：'+g.key})}
  for(const link of links)if(link.status==='confirmed'&&link.relation==='conflicts'&&link.resolution==='pending'&&(selected.has(link.source_id)||selected.has(link.target_id)))blockers.push({code:'CONFLICT_UNRESOLVED',itemId:link.id,message:'存在尚未处理的差异关系'});
  const stale=scope.snapshot_id!==p.active_snapshot;if(stale)blockers.push({code:'STALE_SCOPE',itemId:id,message:'当前项目已有新快照，请新建范围重新核验'});
  return {scope,stale,items,links:links.filter(l=>selected.has(l.source_id)||selected.has(l.target_id)),groups,blockers,summary:{definitions:definitions.length,assertions:assertions.length,confirmed:items.filter(i=>i.status==='confirmed').length,pending:items.filter(i=>i.status==='pending').length,deferred:items.filter(i=>i.status==='deferred').length,rejected:items.filter(i=>i.status==='rejected').length,blockers:blockers.length},aiAdvice:this.aiAdvice(p,scope),audit:this.store.all("SELECT * FROM records WHERE project_id=? AND kind='governance_event' ORDER BY created_at DESC,rowid DESC LIMIT 100",p.id).map(parsed).filter(r=>r.payload.scopeId===id||r.snapshot_id===scope.snapshot_id)};
 }
 create(p,input){this.current(p,input.expectedSnapshot);if(!reason(input.name)||!['current_state','target_specification','mixed'].includes(input.intent))fail('请填写范围名称并选择知识用途');const preview=this.preview(p,{...input,snapshot:input.expectedSnapshot}),requiredModels=input.requiredModels||[];if(!Array.isArray(requiredModels)||requiredModels.some(m=>!MODEL_FILES[m]||(p.modeling_method==='seven'&&['ME','M4','MM','MI'].includes(m))))fail('必要模型类型无效');return this.w.record(p,'review_scope',preview.snapshotId,'draft',{...preview,name:reason(input.name).slice(0,120),purpose:reason(input.purpose),intent:input.intent,requiredModels:[...new Set(requiredModels)],version:1,partial:true})}
 decide(p,scope,input){
  this.writable(p,scope,input);if(!Array.isArray(input.items)||!input.items.length||input.items.length>100||!['confirmed','rejected','deferred'].includes(input.status)||!reason(input.reason))fail('请选择1至100项、处理方式，并填写核验依据');
  const current=this.view(p,scope.id),byId=new Map(current.items.map(i=>[i.type+':'+i.id,i]));
  for(const request of input.items){const item=byId.get(request.type+':'+request.id);if(!item||item.digest!==request.digest)fail('评审项已变化，请刷新并重新核验',409);if(input.status==='confirmed'&&item.type!=='boundary'&&!item.evidenceValid)fail('证据未通过校验，不能确认：'+item.label);if(input.status==='rejected'&&item.type==='assertion'&&item.mandatory)fail('必要引用关系不能排除，请修订模型或调整范围');}
  return this.transaction(()=>{for(const item of input.items)this.store.run('INSERT INTO scope_decisions VALUES(?,?,?,?,?,?,?) ON CONFLICT(scope_id,item_type,item_id) DO UPDATE SET status=excluded.status,note=excluded.note,item_digest=excluded.item_digest,updated_at=excluded.updated_at',scope.id,item.type,item.id,input.status,reason(input.reason),item.digest,new Date().toISOString());scope.payload.version++;this.saveScope(scope);this.audit(p,scope.snapshot_id,'scope_decision',{scopeId:scope.id,items:input.items.map(i=>({id:i.id,type:i.type})),status:input.status,reason:reason(input.reason)});return this.view(p,scope.id)});
 }
 annotate(p,input){
  this.current(p,input.expectedSnapshot);const data=this.w.data(p),node=data.nodes.find(n=>n.id===input.nodeId&&n.model!=='CTX');if(!node||!USAGES[input.usage]||!reason(input.reason))fail('请选择定义、用途并填写依据');const previous=this.store.one('SELECT * FROM knowledge_annotations WHERE snapshot_id=? AND node_id=?',data.snapshot.id,node.id);if((previous?.revision||0)!==input.expectedRevision)fail('用途标注已变化，请刷新',409);
  return this.transaction(()=>{this.store.run('INSERT INTO knowledge_annotations VALUES(?,?,?,?,?,?) ON CONFLICT(snapshot_id,node_id) DO UPDATE SET usage=excluded.usage,reason=excluded.reason,revision=excluded.revision,updated_at=excluded.updated_at',data.snapshot.id,node.id,input.usage,reason(input.reason),(previous?.revision||0)+1,new Date().toISOString());this.audit(p,data.snapshot.id,'knowledge_usage',{nodeId:node.id,from:previous?.usage||node.knowledge.usage,to:input.usage,reason:reason(input.reason)});return {ok:true,notice:'用途标注已保存；相关范围的原评审如已过期，需要重新确认'}});
 }
 link(p,input){
  this.current(p,input.expectedSnapshot);const data=this.w.data(p),a=data.nodes.find(n=>n.id===input.sourceId),b=data.nodes.find(n=>n.id===input.targetId);if(!a||!b||a.id===b.id||[a.model,b.model].includes('CTX')||!LINK_TYPES[input.relation]||!['proposed','confirmed','rejected'].includes(input.status)||!['pending','keep_distinct','current_vs_target'].includes(input.resolution||'pending')||!reason(input.reason))fail('请核对关联定义、关系类型、状态并填写依据');if(input.relation==='same_concept'&&a.model!==b.model)fail('不同模型类型不能直接标为同一概念');if(input.relation==='implements_requirement'&&(a.knowledge.usage!=='current_implementation'||b.knowledge.usage!=='target_requirement'))fail('实现要求关联需要从当前实现指向目标要求，请先核验用途');
  const id=uid('knowledge_link');return this.transaction(()=>{this.store.run("UPDATE knowledge_links SET status='superseded' WHERE snapshot_id=? AND ((source_id=? AND target_id=?) OR (source_id=? AND target_id=?))",data.snapshot.id,a.id,b.id,b.id,a.id);this.store.run('INSERT INTO knowledge_links VALUES(?,?,?,?,?,?,?,?,?)',id,data.snapshot.id,a.id,b.id,input.relation,input.status,input.resolution||'pending',reason(input.reason),new Date().toISOString());this.audit(p,data.snapshot.id,'knowledge_link',{id,sourceId:a.id,targetId:b.id,relation:input.relation,status:input.status,resolution:input.resolution||'pending',reason:reason(input.reason)});return {id,notice:'已记录关联；原定义和证据保留，不自动合并或批准定义'};});
 }
 publish(p,scope,input){
  this.writable(p,scope,input);if(scope.state!=='submitted')fail('请先提交本范围评审');const view=this.view(p,scope.id);if(view.blockers.length)fail('仍有'+view.blockers.length+'项发布阻断，请先核验',422);
  const data=this.w.data(p,scope.snapshot_id),selected=new Set(scope.payload.definitionIds),includedAssertions=view.items.filter(i=>i.type==='assertion'&&i.status==='confirmed').map(i=>i.id),keep=new Set(includedAssertions),subset=structuredClone(data);
  subset.nodes=data.nodes.filter(n=>selected.has(n.id));subset.contexts={};subset.edges=data.edges.filter(e=>selected.has(e.source)&&selected.has(e.target)&&data.semantic.assertions.some(a=>a.subject===e.source&&a.object===e.target&&keep.has(a.id)));subset.models={};for(const[type,[file,list,kind]]of Object.entries(MODEL_FILES))subset.models[file]={model_type:kind,version:'1.0',[list]:subset.nodes.filter(n=>n.model===type)};
  subset.reviews=subset.nodes.map(n=>({node_id:n.id,status:'confirmed',note:'局部基线评审；只适用于声明范围'}));subset.semanticReviews=includedAssertions.map(id=>({assertion_id:id,status:'confirmed',note:'局部基线独立关系评审'}));
  const projected=semanticModel(subset);subset.semantic={...projected,entities:projected.entities.filter(n=>scope.payload.entityIds.includes(n.id)).map(n=>({...n,reviewStatus:selected.has(n.id)?'confirmed':n.reviewStatus})),assertions:projected.assertions.filter(a=>keep.has(a.id)).map(a=>({...a,reviewStatus:'confirmed'}))};subset.semantic.validation={...projected.validation,findings:projected.validation.findings.filter(f=>scope.payload.entityIds.includes(f.subject))};subset.semantic.summary={entities:subset.semantic.entities.length,assertions:subset.semantic.assertions.length,pending:subset.semantic.entities.filter(n=>n.reviewStatus!=='confirmed').length};
  const baselineId=uid('baseline'),publishedAt=new Date().toISOString(),scopeInfo={id:scope.id,name:scope.payload.name,intent:scope.payload.intent,rootIds:scope.payload.rootIds,definitionIds:scope.payload.definitionIds,requiredModels:scope.payload.requiredModels,boundary:scope.payload.boundary,partial:true,projectComplete:false,sourceSnapshot:scope.snapshot_id,excludedAssertions:view.items.filter(i=>i.type==='assertion'&&i.status==='rejected').map(i=>({id:i.id,reason:i.note})),boundaryReason:view.items.find(i=>i.type==='boundary').note};
  subset.manifest={...data.manifest,complete:false,publishedBaseline:{id:baselineId,name:scope.payload.name},knowledgeScope:scopeInfo,knowledgeLinks:view.links.filter(l=>l.status==='confirmed'),scope:'SCOPED_CONFIRMED_BASELINE'};subset.counts=Object.fromEntries(Object.entries(MODEL_FILES).map(([type])=>[type,subset.nodes.filter(n=>n.model===type).length]));for(const key of ['documentInventory','scanInventory','pendingManualRevisions','incrementalImpact'])delete subset.manifest[key];delete subset.quality;
  return this.transaction(()=>{this.store.run('INSERT INTO records VALUES(?,?,?,?,?,?,?)',baselineId,p.id,'baseline',scope.snapshot_id,'published',JSON.stringify({name:scope.payload.name,scopeId:scope.id,scope:scopeInfo,data:subset,publishedAt}),publishedAt);scope.state='published';scope.payload.baselineId=baselineId;scope.payload.version++;this.saveScope(scope);this.audit(p,scope.snapshot_id,'scope_publish',{scopeId:scope.id,baselineId,definitionIds:scope.payload.definitionIds,assertionIds:includedAssertions});return {baselineId,scope:scopeInfo,publishedAt}});
 }
 async handle(p,action,method,input){
  if(action==='review/scopes'&&method==='GET')return {scopes:this.list(p),usages:USAGES,linkTypes:LINK_TYPES};
  if(action==='review/preview'&&method==='POST')return this.preview(p,input);
  if(action==='review/scopes'&&method==='POST')return this.create(p,input);
  if(action==='review/annotations'&&method==='PUT')return this.annotate(p,input);
  if(action==='review/links'&&method==='POST')return this.link(p,input);
  const match=action.match(/^review\/scopes\/([^/]+)(?:\/(decisions|submit|publish))?$/);if(!match)fail('评审接口不存在',404);const scope=this.scope(p,match[1]);
  if(!match[2]&&method==='GET')return this.view(p,scope.id);
  if(method!=='POST')fail('请使用POST提交');
  if(match[2]==='decisions')return this.decide(p,scope,input);
  if(match[2]==='publish')return this.publish(p,scope,input);
  if(match[2]==='submit'){this.writable(p,scope,input);scope.state='submitted';scope.payload.version++;this.saveScope(scope);this.audit(p,scope.snapshot_id,'scope_submit',{scopeId:scope.id});return this.view(p,scope.id)}
  fail('评审操作不存在',404);
 }
}

import {createHash} from 'node:crypto';
const digestBytes=bytes=>createHash('sha256').update(bytes).digest('hex');
