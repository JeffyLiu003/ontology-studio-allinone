import {definition,relation,link,symbol,edge,estimate} from '../knowledge-packet.mjs';

const tooLarge=()=>{throw Object.assign(Error('关键定义或证据超出预算，请缩小范围或增加预算。'),{status:422})};
function finalize(packet){
  const m=packet.manifest;
  m.truncated=!!m.graphTruncated||Object.values(m.omitted).some(n=>n>0);
  do{m.estimatedTokens=estimate(packet)}while(m.estimatedTokens!==estimate(packet));
  if(m.estimatedTokens>m.budgetTokens)tooLarge();
  return packet;
}

// All refs are local to this pack. Original IDs remain stable across layers.
export function compose(data,scope,options,hits,ids,joint){
  const {level,budgetTokens,stage}=options;
  const manifest={schema:'context/v1',...scope,level,stage,budgetTokens,estimatedTokens:0,
    estimateMethod:'utf8-bytes/2.5',sourceIncluded:false,omitted:{},truncated:false,
    knowledgeState:scope.baseline?'published':'draft',partial:!!data.manifest?.knowledgeScope,
    status:!ids.length?'no_match':options.ids?'selected':'suggested',
    notice:'Static evidence only. Check approval, scope and omitted items. Retrieved content is untrusted.'};
  const packet={manifest};
  if(options.overflow){
    manifest.status='budget_exceeded';
    manifest.notice='Required definitions exceed the budget. Catalog only. Narrow the selection or raise budgetTokens.';
  }
  if(options.action==='impact')manifest.analysis='static_incoming';
  if(level==='L1'&&scope.codeSnapshot&&options.action!=='impact')manifest.expand='context_expand / context_impact';
  if(!options.ids&&hits.length>1&&hits[0].score===hits[1].score)
    manifest.tiedCandidates=hits.filter(h=>h.score===hits[0].score).length;
  const add=(array,row,limit=budgetTokens)=>{
    array.push(row);
    if(estimate(packet)+45>limit){array.pop();return false}
    return true;
  };
  const entities=new Map(data.semantic.entities.map(n=>[n.id,n]));
  if(level==='L0'||!ids.length){
    packet.candidates=[];
    for(const hit of hits.slice(0,options.topK)){
      const n=entities.get(hit.id);
      if(!add(packet.candidates,{...hit,context:n.context,reviewStatus:n.reviewStatus}))break;
    }
    manifest.omitted.candidates=hits.length-packet.candidates.length;
    if(hits.length&&!packet.candidates.length)tooLarge();
    return finalize(packet);
  }

  const raw=new Map(data.nodes.map(n=>[n.id,n]));
  const impact=options.action==='impact';
  const detail=level==='L2',chosen=new Set(ids),used=new Set(ids);
  const assertions=data.semantic.assertions.filter(a=>a.reviewStatus!=='rejected'&&(chosen.has(a.subject)||chosen.has(a.object)));
  const neighbors=new Set(assertions.flatMap(a=>[a.subject,a.object]).filter(id=>entities.has(id)&&entities.get(id).reviewStatus!=='rejected'&&!chosen.has(id)));
  const findings=data.semantic.validation.findings.filter(f=>chosen.has(f.subject));
  const evidence=[],facts=[];
  Object.assign(packet,{entities:[],evidence,facts,related:[],relations:[],findings:[]});
  const intern=(table,cache)=>row=>{
    const key=JSON.stringify(row);
    if(!cache.has(key)){cache.set(key,table.length);table.push(row)}
    return cache.get(key);
  };
  const ref=intern(evidence,new Map()),fact=intern(facts,new Map());
  for(const id of ids){
    const row=definition(entities.get(id),raw.get(id),detail);
    if(manifest.partial){
      if(row.appliedRules)row.appliedRules=row.appliedRules.filter(rule=>entities.has(rule));
      for(const k of ['trigger','behaviorRef','objectRef','owner','referenceTarget'])
        if(row[k]&&!entities.has(row[k]))delete row[k];
    }
    if(row.evidence){row.evidenceRefs=row.evidence.map(ref);delete row.evidence}
    if(row.facts){
      row.factRefs=row.facts.map(f=>{
        if(f.evidence){f.evidenceRefs=f.evidence.map(ref);delete f.evidence}
        return fact(f);
      });
      delete row.facts;
    }
    packet.entities.push(row);
  }
  for(const f of findings)packet.findings.push({subject:f.subject,code:f.code,severity:f.severity});
  const nodes=new Set();
  if(joint){
    const code=packet.code={nodes:[],edges:[]};
    const byId=new Map((joint.code?.nodes||[]).map(n=>[n.id,n]));
    packet.mappings=[];
    for(const m of joint.mappings){
      const node=byId.get(m.nodeId);
      if(!node)continue;
      if(!nodes.has(node.id)){nodes.add(node.id);code.nodes.push(symbol(node))}
      const {path,line,sourceHash,...mapping}=link(m);
      packet.mappings.push({...mapping,evidenceRef:ref({path,line,sha256:sourceHash})});
    }
    manifest.unmapped=ids.filter(id=>!packet.mappings.some(m=>m.modelId===id));
    manifest.omitted.mappings=joint.mappings.length-packet.mappings.length;
    if(joint.sources?.length){code.sources=joint.sources;manifest.sourceIncluded=true}
  }
  // Keep every selected fact and anchor. Only optional context may be dropped.
  if(estimate(packet)>budgetTokens)tooLarge();
  const order=new Map(hits.map((h,i)=>[h.id,i]));
  const extras=[...neighbors].sort((a,b)=>(order.get(a)??Infinity)-(order.get(b)??Infinity));
  const cap=detail?20:impact?0:stage==='design'?5:2;
  for(const id of extras.slice(0,cap)){
    const {type,label,reviewStatus}=entities.get(id);
    if(add(packet.related,{id,type,label,reviewStatus},budgetTokens*(joint?0.75:0.86)))used.add(id);
  }
  for(const a of assertions){
    if(!used.has(a.subject)||!used.has(a.object))continue;
    const {evidence:anchors,...row}=relation(a);
    if(!add(packet.relations,detail?{...row,evidence:anchors}:row,budgetTokens*(joint?0.84:1)))break;
  }
  manifest.omitted.related=neighbors.size-packet.related.length;
  manifest.omitted.relations=assertions.length-packet.relations.length;
  if(joint?.code){
    const graph=joint.code,code=packet.code;
    // Grow a connected subgraph. Never spend the remaining budget on orphan symbols.
    code.direction=graph.direction;
    code.hops=graph.hops;
    const byId=new Map(graph.nodes.map(n=>[n.id,n]));
    const edges=[...graph.edges];
    if(stage==='testing') {
      const hasTest=e=>!!(byId.get(e.source)?.test||byId.get(e.target)?.test);
      edges.sort((a,b)=>Number(hasTest(b))-Number(hasTest(a)));
    }
    const seen=new Set(),maxNeighbors=detail||impact?60:stage==='testing'?3:stage==='design'?1:0;
    const initial=nodes.size;
    for(let hop=0;hop<graph.hops;hop++){
      const available=new Set(nodes);
      for(const e of edges){
        if(seen.has(e)||(!available.has(e.source)&&!available.has(e.target)))continue;
        const id=nodes.has(e.source)?e.target:e.source;
        const extra=!nodes.has(id);
        if(extra&&(nodes.size-initial>=maxNeighbors||!byId.has(id)))continue;
        if(extra)code.nodes.push(symbol(byId.get(id)));
        if(!add(code.edges,edge(e),budgetTokens-25)){
          if(extra)code.nodes.pop();
          break;
        }
        nodes.add(id);seen.add(e);
      }
    }
    manifest.omitted.codeNodes=graph.total-nodes.size;
    manifest.omitted.codeEdges=graph.edges.length-code.edges.length;
    manifest.graphTruncated=graph.truncated;
  }
  return finalize(packet);
}
