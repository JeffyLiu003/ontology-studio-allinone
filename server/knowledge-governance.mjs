import {createHash} from 'node:crypto';

export const USAGES={current_implementation:'当前实现',target_requirement:'目标要求',historical_reference:'历史参考',unclassified:'用途待核验'};
export const LINK_TYPES={same_concept:'同一概念的不同声明',implements_requirement:'实现目标要求',conflicts:'存在差异',related:'相关但不等价'};
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function knowledgeOf(node,annotation){
 const origin=node.aiAnalysis||node.status==='AI_DRAFT'?'ai':node.humanEdited||node.sourceKind==='human'?'human':node.sourceKind==='document'||node.status==='DOCUMENT'?'document':'code';
 const paths=(node.evidence||[]).map(e=>e.path||'').join('\n');
 const inferredUsage=origin==='code'?'current_implementation':/\/(?:legacy|historical)\//i.test('/'+paths)?'historical_reference':/\/(?:requirements|需求)\//i.test('/'+paths)?'target_requirement':'unclassified';
 return {origin,usage:annotation?.usage||inferredUsage,usageLabel:USAGES[annotation?.usage||inferredUsage],classificationBasis:annotation?'人工标注':'来源推定，仍需核验',reason:annotation?.reason||'',revision:annotation?.revision||0,notice:'用途与出处不代表业务批准；当前代码与目标要求可以分别成立'};
}
export function decorateKnowledge(data,annotations=[]){
 const map=new Map(annotations.map(a=>[a.node_id,a]));
 data.nodes=data.nodes.map(n=>({...n,knowledge:knowledgeOf(n,map.get(n.id))}));return data;
}
const normalize=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function equivalentCandidates(data,selected){
 const keys=new Map(),nodes=data.nodes.filter(n=>n.model!=='CTX');
 for(const n of nodes)for(const value of new Set([n.label,n.name,n.alias].map(normalize).filter(Boolean))){const key=n.model+':'+value;keys.set(key,[...(keys.get(key)||[]),n])}
 return [...keys].filter(([,rows])=>rows.length>1&&(!selected||rows.some(n=>selected.has(n.id)))).map(([key,rows])=>({key,candidates:rows.map(n=>({id:n.id,model:n.model,label:n.label,knowledge:n.knowledge||knowledgeOf(n),inScope:!selected||selected.has(n.id)})),notice:'仅按名称或别名匹配；需要核对定义、适用范围和证据，不自动合并'}));
}

// These are explicit model dependencies, not a traversal of every incoming graph edge.
const referenceKeys=new Set(['targetAggregate','sourceAggregate','sourceObjectRef','targetObject','ownerEntity','objectRef','behaviorRef','producerBehaviorRef','producerEntityRef','ruleRef','triggerEventRef','eventRef','roleRef','role_ref','subFlowRef','queryReportRef','screenRef','interfaceRef','permissionRef','actorRef']);
const referenceLists=new Set(['appliedRules','requiredPermissions','roleRefs','businessObjectRefs','targetObjectRefs','inheritsFrom']);
export function explicitReferences(node){
 const refs=[];
 const walk=(value,path='')=>{if(!value||typeof value!=='object')return;if(Array.isArray(value)){value.forEach((v,i)=>walk(v,`${path}[${i}]`));return}
  for(const[key,v]of Object.entries(value)){if(['evidence','sourceDefinition','sourceDeclaration','implementation','knowledge'].includes(key))continue;const at=path?path+'.'+key:key;if(referenceKeys.has(key)&&typeof v==='string'&&v)refs.push({target:v,path:at});if(referenceLists.has(key)&&Array.isArray(v))for(const id of v)if(typeof id==='string'&&id)refs.push({target:id,path:at});walk(v,at)}
 };walk(node);return refs;
}
export function expandScope(data,rootIds){
 const nodes=new Map(data.nodes.filter(n=>n.model!=='CTX').map(n=>[n.id,n]));
 if(!Array.isArray(rootIds)||!rootIds.length||rootIds.length>50||rootIds.some(id=>!nodes.has(id)))throw Error('请选择当前快照中1至50个业务定义');
 const selected=new Set(rootIds),dependencies=[],missing=[];
 for(const id of selected){for(const ref of explicitReferences(nodes.get(id))){if(!nodes.has(ref.target)){missing.push({source:id,...ref,notice:'必要引用未成为可独立评审的业务定义'});continue}dependencies.push({source:id,...ref});selected.add(ref.target)}if(selected.size>300)throw Error('必要依赖超过300个定义，请缩小业务范围')}
 return {rootIds:[...new Set(rootIds)],definitionIds:[...selected],addedIds:[...selected].filter(id=>!rootIds.includes(id)),dependencies,missing};
}
