import {termsFor,relevance} from './relevance.mjs';

export const priority={
  analysis:['M3','M2','M1','M4','ME','M6'],
  design:['MI','MM','M6','M2','M3','ME'],
  development:['M3','M2','MI','MM','M1'],
  testing:['M3','M6','M2','MI','M5'],
  review:['M3','MI','MM','M2','M5']
};
const anchor=({path,line,sha256})=>({path,line,sha256});
const cleanFact=({evidence,...fact})=>({...fact,evidence:evidence?.map(anchor)});
export function definition(n,raw={},detail=false){
  const {id,type,label,reviewStatus,origin,context,expression,branchPath,outcome,endpoint}=n;
  const row={id,type,label,reviewStatus:reviewStatus||'pending',origin,usage:n.knowledge?.usage,context,
    expression:expression??raw.expression,branchPath:branchPath??raw.branchPath,outcome:outcome??raw.outcome,
    endpoint:endpoint??raw.endpoint,evidence:n.evidence?.map(anchor)};
  if(row.expression && row.outcome){
    const o=row.outcome;
    row.branchEffect=(o.when?'条件成立':'条件不成立')+' → '+(o.kind==='THROW'?'抛出 '+[o.exception,o.code].filter(Boolean).join(' '):
      o.kind==='RETURN'?'提前返回 '+(o.value||''):o.kind)+'。继续执行须避开此分支，仍需检查前置条件。';
  }
  if(n.owner)row.owner=n.owner;
  if(n.type==='Field')Object.assign(row,{dataType:n.dataType,required:n.required,referenceTarget:n.referenceTarget});
  if(n.description&&!row.expression)row.description=n.description.slice(0,detail?1000:180);
  if(raw.lifecycle?.length)row.states=raw.lifecycle;
  if(raw.tableMappings?.length)row.tables=raw.tableMappings.map(t=>({name:t.tableName,
    columns:detail?t.columnMappings?.map(c=>[c.attributeRef,c.column,c.length,c.precision,c.scale]):undefined}));
  if(raw.inputParameters)row.inputs=raw.inputParameters.map(p=>[p.name,p.dataType,p.required]);
  if(raw.outputResult)row.output=raw.outputResult.map(o=>o.dataType);
  if(raw.trigger?.behaviorRef)row.trigger=raw.trigger.behaviorRef;
  if(raw.appliedRules?.length)row.appliedRules=raw.appliedRules;
  if(raw.authorizationDeclarations?.length)row.authorization=raw.authorizationDeclarations;
  if(raw.behaviorRef)row.behaviorRef=raw.behaviorRef;
  if(raw.objectRef)row.objectRef=raw.objectRef;
  if(n.implementationFacts?.length||raw.implementationFacts?.length){
    const facts=n.implementationFacts||raw.implementationFacts;
    row.facts=detail?facts.map(cleanFact):facts.map(({symbol,transaction,idempotencyHints,stateWrites,outboundCalls,calculations})=>
      ({symbol,transaction:transaction?.propagation,idempotencyHints,stateWrites,outboundCalls,calculations}));
  }
  if(detail){
    if(raw.exceptionPaths)row.exceptions=raw.exceptionPaths.map(x=>[x.exceptionType,x.code]);
    if(raw.attributes)row.fields=raw.attributes.map(f=>[f.name,f.javaType||f.type,f.required]);
    if(raw.activities)row.conditions=raw.activities.filter(a=>a.conditionExpression).map(a=>a.conditionExpression);
  }
  return row;
}
export function relation(a){
  const {id,subject,predicate,object,kind,reviewStatus}=a;
  return {id,subject,predicate,object,kind,reviewStatus,evidence:a.evidence?.map(anchor)};
}
export function symbol(n){
  const {id,name,qualifiedName,kind,filePath,startLine,endLine,signature,test}=n;
  return {id,name,qualifiedName,kind,filePath,startLine,endLine,signature,test};
}
export const link=({modelId,nodeId,confidence,status,path,line,sourceHash,currentMatchesIndex})=>
  ({modelId,nodeId,confidence,status,path,line,sourceHash,currentMatchesIndex});
export const edge=({source,target,kind,line})=>({source,target,kind,line});

// A provider-independent estimate for JSON payloads, never reported as metered usage.
export const estimate=value=>Math.ceil(Buffer.byteLength(JSON.stringify(value))/2.5);
export function knowledgePacket(data,input,joint){
  const {ids,requirement,stage='development',format='compact',budgetTokens=3000}=input;
  if(!Number.isInteger(budgetTokens)||budgetTokens<1000||budgetTokens>16000)throw Error('知识预算应为 1000–16000 Token');
  if(!Object.hasOwn(priority,stage)||!['compact','detailed'].includes(format))throw Error('不支持的阶段或格式');
  if(typeof requirement!=='string'||!requirement.trim())throw Error('请填写编码需求');
  if(!Array.isArray(ids)||!ids.length||ids.length>20)throw Error('请选择 1 至 20 个业务定义');
  const s=data.semantic,roots=new Set(ids),selected=new Set(ids),raw=new Map(data.nodes.map(n=>[n.id,n]));
  const valid=new Set(s.entities.map(n=>n.id));
  if(ids.some(id=>!valid.has(id)))throw Error('包含不存在的模型 ID');
  for(let i=0;i<(input.depth===2?2:1);i++){
    const prior=new Set(selected);
    for(const a of s.assertions)if(prior.has(a.subject)||prior.has(a.object)){
      selected.add(a.subject);selected.add(a.object);
    }
  }
  const groups=termsFor(requirement);
  const rank=n=>{
    const idx=priority[stage].indexOf(n.type);
    return (roots.has(n.id)?100000:0)+relevance(n,groups).score+(idx<0?0:12-idx*2);
  };
  const ordered=s.entities.filter(n=>selected.has(n.id)).map(n=>[rank(n),n])
    .sort((a,b)=>b[0]-a[0]||a[1].id.localeCompare(b[1].id)).map(([,n])=>n);
  const assertions=s.assertions.filter(a=>selected.has(a.subject)&&selected.has(a.object));
  const findings=s.validation.findings.filter(f=>selected.has(f.subject));
  const manifest={projectId:data.project.id,snapshot:{id:data.snapshot.id},baseline:data.manifest?.publishedBaseline?.id||null,
    scope:data.manifest?.knowledgeScope?.name,knowledgeState:data.manifest?.publishedBaseline?'published':'draft',
    partial:!!data.manifest?.knowledgeScope,stage,format,budgetTokens,estimatedTokens:0,estimateMethod:'utf8-bytes/2.5',
    sourceIncluded:false,truncated:false,omitted:{},notice:'静态候选需核验。缺失不代表不存在，截断时缩小范围或按 ID 读取证据。'};
  const links=(data.manifest?.knowledgeLinks||[]).filter(l=>selected.has(l.source_id)||selected.has(l.target_id));
  const ontology={manifest,entities:[],assertions:[],findings:[]};
  if(links.length)ontology.knowledgeLinks=[];
  if(data.manifest?.conflictDecisions?.length)manifest.conflictDecisionCount=data.manifest.conflictDecisions.length;
  const code=joint?{codeSnapshot:joint.codeSnapshot,materialId:joint.materialId,nodes:[],edges:[],truncated:!!joint.code?.truncated}:null;
  const result=joint?{ontology,mappings:[],code,sourceIncluded:false}:ontology;
  const used=new Set(),seenNodes=new Set();
  let cost=estimate(result)+125;
  function put(array,item,limit=1){
    const size=estimate(item)+1;
    if(cost+size>budgetTokens*limit)return false;
    array.push(item);cost+=size;return true;
  }
  function include(n,limit){
    const item=definition(n,raw.get(n.id),format==='detailed');
    if(!put(ontology.entities,item,limit))return false;
    used.add(n.id);return true;
  }
  for(const n of ordered.filter(n=>roots.has(n.id))){
    if(!include(n,1))throw Error('所选定义超出知识预算，请减少 ids 或增加 budgetTokens。不会静默丢弃选中规则。');
  }
  if(joint){
    const symbols=new Map(joint.code?.nodes.map(n=>[n.id,n])||[]);
    for(const m of joint.mappings){
      const n=symbols.get(m.nodeId);
      if(!n)continue;
      if(!seenNodes.has(n.id)){
        if(cost+estimate(symbol(n))+estimate(link(m))+2>budgetTokens*0.96)continue;
        if(!put(code.nodes,symbol(n),0.94))continue;
        seenNodes.add(n.id);
      }
      put(result.mappings,link(m),0.96);
    }
  }
  if(links.length){
    for(const {source_id,target_id,status,relation} of links)put(ontology.knowledgeLinks,{source_id,target_id,status,relation},0.86);
    manifest.omitted.knowledgeLinks=links.length-ontology.knowledgeLinks.length;
  }
  for(const n of ordered)if(!roots.has(n.id))include(n,joint?0.72:0.76);
  for(const a of assertions)if(used.has(a.subject)&&used.has(a.object))put(ontology.assertions,relation(a),joint?0.86:0.94);
  for(const f of findings)if(used.has(f.subject))put(ontology.findings,{subject:f.subject,code:f.code,severity:f.severity},0.96);
  if(joint){
    const graph=joint.code;
    const neighbors=(graph?.nodes||[]).filter(n=>!seenNodes.has(n.id)).map(n=>[relevance(n,groups).score+(stage==='testing'&&n.test?30:0),n]);
    for(const [,n]of neighbors.sort((a,b)=>b[0]-a[0]))if(put(code.nodes,symbol(n),0.92))seenNodes.add(n.id);
    for(const e of graph?.edges||[])if(seenNodes.has(e.source)&&seenNodes.has(e.target))put(code.edges,edge(e));
    manifest.omitted.mappings=joint.mappings.length-result.mappings.length;
    manifest.omitted.codeNodes=(graph?.total||0)-seenNodes.size;
    manifest.omitted.codeEdges=(graph?.edges.length||0)-code.edges.length;
    code.truncated||=!!(manifest.omitted.codeNodes||manifest.omitted.codeEdges);
  }
  Object.assign(manifest.omitted,{entities:ordered.length-used.size,assertions:assertions.length-ontology.assertions.length,
    findings:findings.length-ontology.findings.length});
  manifest.boundaryCount=s.assertions.filter(a=>selected.has(a.subject)!==selected.has(a.object)).length;
  manifest.truncated=Object.values(manifest.omitted).some(Boolean)||!!code?.truncated;
  do{manifest.estimatedTokens=estimate(result)}while(manifest.estimatedTokens!==estimate(result));
  if(manifest.estimatedTokens>budgetTokens)throw Error('知识预算不足，请缩小选择范围');
  return result;
}
