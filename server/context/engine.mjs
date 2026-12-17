import {randomUUID} from 'node:crypto';
import {priority} from '../knowledge-packet.mjs';
import {plan,rank,roots,scoreQuery} from './retriever.mjs';
import {compose} from './packet.mjs';

const defaults={stage:'development',budgetTokens:3000,topK:8,useCode:true};
const check=(ok,message,status=400)=>{if(!ok)throw Object.assign(Error(message),{status})};
const range=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
function validateSettings(s){
  check(Object.hasOwn(priority,s.stage)&&typeof s.stage==='string','不支持的研发阶段');
  check(range(s.budgetTokens,1000,16000),'知识预算应为 1000–16000 Token');
  check(range(s.topK,1,20),'候选数量应为 1–20');
  check(typeof s.useCode==='boolean','代码关联开关无效');
  return s;
}
const elapsed=start=>Math.round((performance.now()-start)*100)/100;

export class ContextEngine {
  constructor(store,workbench,graph){
    Object.assign(this,{store,workbench,graph});
    store.db.exec(`CREATE TABLE IF NOT EXISTS context_traces(
      seq INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      metrics TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS context_project ON context_traces(project,seq)`);
  }
  settings(){
    const row=this.store.one("SELECT value FROM platform_settings WHERE key='context.v1'");
    return {...defaults,...JSON.parse(row?.value||'{}')};
  }
  save(s){
    check(s&&Object.keys(s).every(k=>Object.hasOwn(defaults,k)),'上下文配置无效');
    this.store.run("INSERT OR REPLACE INTO platform_settings(key,value) VALUES('context.v1',?)",JSON.stringify(validateSettings(s)));
    return this.settings();
  }
  history(p){
    const rows=this.store.all('SELECT metrics FROM context_traces WHERE project=? ORDER BY seq DESC LIMIT 100',p.id).map(r=>JSON.parse(r.metrics));
    const sorted=rows.map(r=>r.ms).sort((a,b)=>a-b);
    const pct=q=>sorted[Math.ceil(q*rows.length)-1]??null;
    return {rows,p50:pct(.5),p95:pct(.95)};
  }
  run(p,action,input){
    const start=performance.now(),trace={id:randomUUID(),time:new Date().toISOString(),action};
    try{
      const result=this.resolve(p,action,input,trace);
      trace.ms=elapsed(start);
      return {...result,trace};
    }catch(e){
      trace.status='error';trace.ms=elapsed(start);
      e.traceId=trace.id;
      throw e;
    }finally{
      // Log identifiers and metrics only, never queries, source text, or returned facts.
      this.store.run('INSERT INTO context_traces(project,metrics) VALUES(?,?)',p.id,JSON.stringify(trace));
      this.store.run('DELETE FROM context_traces WHERE project=? AND seq NOT IN (SELECT seq FROM context_traces WHERE project=? ORDER BY seq DESC LIMIT 100)',p.id,p.id);
    }
  }
  resolve(p,action,input,trace){
    const start=performance.now();
    check(input&&typeof input==='object'&&!Array.isArray(input),'请求格式无效');
    const allowed=new Set(['snapshot','baseline','materialId','codeSnapshot','stage','level','budgetTokens','topK','useCode','ids','requirement']);
    if(action==='resolve')allowed.add('pinnedIds');
    if(action==='expand')allowed.add('includeSource');
    if(action==='impact')allowed.add('hops');
    if(action==='evaluate')allowed.add('expectedIds');
    check(Object.keys(input).every(k=>allowed.has(k)),'不支持的上下文参数');
    const o=validateSettings({...this.settings(),...input});
    for(const key of ['baseline','snapshot','codeSnapshot','materialId'])
      if(key in input)check(typeof input[key]==='string'&&input[key].trim()&&input[key].length<=160,'版本参数无效');
    const expand=action==='expand',impact=action==='impact',evaluate=action==='evaluate';
    const level=expand?'L2':impact?'L1':o.level??'L1';
    check(['L0','L1','L2'].includes(level),'未知上下文层级');
    check(!('includeSource' in input)||(typeof input.includeSource==='boolean'&&expand),'仅展开证据时可请求源码');
    check(!('ids' in input)||(!evaluate&&level!=='L0'),'此模式只支持自动检索');
    check(!expand&&!impact||(o.snapshot||o.baseline)&&o.ids,'请固定业务版本并提供定义 ID');
    check((o.requirement===undefined||typeof o.requirement==='string')&&(o.requirement||'').length<=4000&&(o.requirement?.trim()||expand||impact),'请填写研发需求，最多 4000 字符');
    if(o.hops!==undefined)check(range(o.hops,1,2),'影响范围仅支持一层或两层');
    const data=o.baseline?this.workbench.published(p,o.baseline):this.workbench.data(p,o.snapshot||p.active_snapshot);
    check(data.project.id===p.id&&(!o.snapshot||o.snapshot===data.snapshot.id),'业务版本不一致',409);
    const scope={projectId:p.id,snapshot:data.snapshot.id,baseline:o.baseline||null};
    const requestedCode=!!(o.codeSnapshot||o.materialId||impact||o.includeSource);
    const useCode=input.useCode??(requestedCode||(!expand&&o.useCode));
    if(o.includeSource)check(!data.manifest?.knowledgeScope,'局部基线仅允许读取范围内的定义与锚点。');
    check(useCode||!(o.codeSnapshot||o.materialId||impact||o.includeSource),'仅本体模式不能指定代码版本或读取源码');
    if(useCode){
      let codeSnapshot=o.codeSnapshot,materialId=o.materialId||'primary';
      if(!codeSnapshot){
        check(!expand&&!impact,'请固定代码快照',409);
        const versions=new Map(this.graph.builds(p).filter(b=>!o.materialId||b.material_id===o.materialId)
          .map(b=>[b.material_id+'/'+b.graph_snapshot,b]));
        check(versions.size<=1,'存在多个代码版本，请指定资料和代码快照。',409);
        const build=versions.values().next().value;
        check(build||!o.materialId,'当前资料无代码快照',409);
        if(build){materialId=build.material_id;codeSnapshot=build.graph_snapshot}
      }
      if(codeSnapshot)Object.assign(scope,{materialId,codeSnapshot});
    }
    const valid=new Set(data.semantic.entities.map(n=>n.id));
    const idsValid=list=>Array.isArray(list)&&range(list.length,1,20)&&new Set(list).size===list.length&&list.every(id=>valid.has(id));
    if('pinnedIds' in input)check(idsValid(o.pinnedIds)&&!o.ids&&level!=='L0','请选择当前范围内的 1 至 20 个定义');
    if('ids' in input)check(idsValid(o.ids),'请选择当前范围内的 1 至 20 个定义');
    if(evaluate)check(idsValid(o.expectedIds)&&level!=='L0','请选择当前范围内的评测目标');
    if(o.codeSnapshot)check(/^[a-f0-9]{16}$/.test(o.codeSnapshot),'代码版本格式无效');
    const links=scope.codeSnapshot?this.graph.mappings(p,data,scope.materialId,scope.codeSnapshot).filter(m=>valid.has(m.modelId)):[];
    trace.loadMs=elapsed(start);
    const searchStart=performance.now();
    const query=plan(o.requirement||'',o.stage);
    const hits=rank(data,links,query);
    const ids=o.ids||[...new Set([...(o.pinnedIds||[]),...roots(data,links,hits)])];
    check(level==='L0'||ids.length<=20,'匹配规则过多，请缩小范围。',422);
    trace.searchMs=elapsed(searchStart);
    const graphStart=performance.now();
    let joint;
    if(level!=='L0'&&ids.length&&scope.codeSnapshot){
      const args={...scope,ids,hops:o.hops??(impact?2:1),direction:impact?'in':'both',limit:impact?60:40,includeSnippets:false};
      joint=this.graph.joint(p,data,args,links);
      if(joint.code&&data.manifest?.knowledgeScope){
        const allowed=new Set(links.map(m=>m.nodeId));
        joint.code.nodes=joint.code.nodes.filter(n=>allowed.has(n.id));
        joint.code.edges=joint.code.edges.filter(e=>allowed.has(e.source)&&allowed.has(e.target));
        joint.code.truncated||=joint.code.total>joint.code.nodes.length;
        joint.code.total=joint.code.nodes.length;
      }
      if(o.includeSource){
        const nodeIds=[...new Set(joint.mappings.map(m=>m.nodeId))];
        check(nodeIds.length===1,'请只展开一个已定位的代码符号。');
        const src=this.graph.source(p,scope.materialId,scope.codeSnapshot,nodeIds[0]);
        joint.sources=[{...src,preview:true}];
      }
    }
    trace.graphMs=elapsed(graphStart);
    const packStart=performance.now();
    let packet;
    try{
      packet=compose(data,scope,{...o,level,action},hits,ids,joint);
    }catch(e){
      if(e.status!==422||o.ids||level!=='L1'||action!=='resolve')throw e;
      // Keep mandatory guards indivisible. Return a catalog for explicit selection
      // rather than a plausible-looking partial task packet.
      packet=compose(data,scope,{...o,level:'L0',action,overflow:true},hits,ids);
    }
    const m=packet.manifest;
    Object.assign(trace,{level:m.level,stage:o.stage,materialId:scope.materialId,snapshot:scope.snapshot,baseline:scope.baseline,codeSnapshot:scope.codeSnapshot,
      status:m.status,candidates:hits.length,estimatedTokens:m.estimatedTokens,budgetTokens:o.budgetTokens,
      truncated:m.truncated,packMs:elapsed(packStart),definitions:packet.entities?.length||0,mappings:packet.mappings?.length||0});
    if(evaluate)trace.evaluation=scoreQuery(hits,o.expectedIds,packet.entities?.map(n=>n.id)||[]);
    return {packet,expansions:query.expansions,candidates:hits.slice(0,o.topK)};
  }
}
