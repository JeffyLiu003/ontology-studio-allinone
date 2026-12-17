import {termsFor,relevance} from '../relevance.mjs';
import {priority} from '../knowledge-packet.mjs';

// Expand capabilities, never project IDs, business definition IDs or Java class names.
const vocabulary=[
  [/重复|二次|再扣|相同的?请求|重发|duplicate/i,'幂等'],
  [/扣款|扣钱|扣了|再扣|入账|debit/i,'支付 过账'],
  [/重复过账|二次入账|再扣|重复扣款/,'清算'],
  [/送去检查|送检|进入筛查|送审|送往检查/,'派发 筛查'],
  [/互不影响|不影响|独立处理/,'隔离'],
  [/再次尝试|重新执行/,'重试']
];
export function plan(requirement,stage){
  const expansions=vocabulary.filter(([re])=>re.test(requirement)).map(([,text])=>text);
  const groups=termsFor([...expansions,requirement].join(' '));
  return {groups,expansions,stage};
}

export function rank(data,links,query){
  const symbols=new Map();
  for(const m of links){
    if(!symbols.has(m.modelId))symbols.set(m.modelId,[]);
    symbols.get(m.modelId).push(m.symbol);
  }
  const order=priority[query.stage];
  const hits=[];
  for(const n of data.semantic.entities){
    if(n.reviewStatus==='rejected')continue;
    const names=symbols.get(n.id);
    const {score,reasons}=relevance(names?{...n,qualifiedName:names.join(' ')}:n,query.groups);
    if(!score)continue;
    const idx=order.indexOf(n.type);
    // A short capability name is usually better served by the operation than
    // by several identically named branches or a field in its data model.
    const brief=query.groups.length<=3;
    const bias=brief&&n.type==='M2'?5:brief&&n.type==='Field'?-8:0;
    hits.push({id:n.id,label:n.label,type:n.type,reasons,score:Math.max(1,score+bias+(idx<0?0:order.length-idx))});
  }
  return hits.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
}

// Include the other guards of the same declaration, even if only one matches the query.
// The source path and signature disambiguate overloads when a graph is unavailable.
export function roots(data,links,hits){
  if(!hits.length)return [];
  const top=hits[0].id;
  const models=new Map(data.semantic.entities.map(n=>[n.id,n]));
  const initial=models.get(top);
  if(!['M2','M3','M6','MI'].includes(initial.type))return [top];
  // Flows/HTTP endpoints may enter through a controller; follow declared rules
  // to the most relevant implementation before gathering sibling guards.
  const raw=data.nodes.find(n=>n.id===top);
  const ref=raw?.trigger?.behaviorRef||raw?.behaviorRef;
  const behavior=ref?data.nodes.find(n=>n.id===ref):raw;
  const rules=new Set(behavior?.appliedRules||[]);
  const direct=new Set(links.filter(m=>m.modelId===top).map(m=>m.nodeId));
  const linkedGuard=links.some(m=>direct.has(m.nodeId)&&models.get(m.modelId)?.type==='M3');
  const action=behavior?.implementation?.[0]?.method;
  const sameAction=action&&hits.find(n=>n.type==='M3'&&rules.has(n.id)&&
    models.get(n.id).implementationFacts?.[0]?.symbol?.split('.').at(-1)===action);
  const primary=sameAction?.id||(linkedGuard?top:(hits.find(n=>n.type==='M3'&&rules.has(n.id))?.id||top));
  const declarations=new Set(links.filter(m=>m.modelId===primary).map(m=>m.nodeId));
  const group=new Set(links.filter(m=>declarations.has(m.nodeId)).map(m=>m.modelId));
  const key=n=>{
    const f=n.implementationFacts?.[0],path=n.evidence?.[0]?.path;
    return f?.signature&&path?JSON.stringify([path,f.signature,f.line]):null;
  };
  const owner=key(models.get(primary));
  const guards=data.semantic.entities.filter(n=>n.type==='M3'&&n.reviewStatus!=='rejected'&&
    (n.id===primary||group.has(n.id)||(owner&&key(n)===owner)));
  guards.sort((a,b)=>(a.evidence?.[0]?.line||0)-(b.evidence?.[0]?.line||0));
  return [...new Set([...guards.map(n=>n.id),top])];
}

export function scoreQuery(ranked,expected,returned){
  const ranks=expected.map(id=>ranked.findIndex(row=>row.id===id)+1);
  const first=Math.min(...ranks.filter(Boolean));
  return {ranks,recall5:ranks.filter(x=>x&&x<=5).length/ranks.length,
    recall10:ranks.filter(x=>x&&x<=10).length/ranks.length,
    reciprocalRank:Number.isFinite(first)?1/first:0,
    coverage:expected.filter(id=>returned.includes(id)).length/expected.length};
}
