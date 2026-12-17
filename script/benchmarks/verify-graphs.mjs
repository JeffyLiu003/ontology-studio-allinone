// Replay graph checks without the LLM. Only inputs created by build-fixture.mjs are writable.
import assert from 'node:assert/strict';
import {realpathSync,existsSync,readFileSync,writeFileSync,mkdtempSync,unlinkSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve,basename,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createStudio} from '../../server/index.mjs';
import {ProjectTools} from '../../skills/ontology-context-init/mcp/project-tools.mjs';
import {estimate} from '../../server/knowledge-packet.mjs';

const base=realpathSync(resolve(import.meta.dirname,'../../.runtime/benchmarks'));
const dir=realpathSync(process.argv[2]);
assert.ok(dir.startsWith(base+sep+'graphs-')&&existsSync(join(dir,'studio.sqlite')));
const samples=JSON.parse(readFileSync(process.argv[3]||join(import.meta.dirname,'guard-cases.json')));
const app=createStudio({runtime:dir,noSeed:true});
const out=mkdtempSync(join(dir,'verification-'));
console.log('Verification:',out);
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+app.server.address().port;
const summary=[],temporary=[];
try{
  for(const p of app.store.projects()){
    assert.ok(realpathSync(p.path).startsWith(dir+sep+'input-'));
    const {graph,build}=app.codegraph.graph(p),data=app.workbench.data(p);
    const config=join(p.path,'.ontology-evaluation-'+basename(out)+'.json');
    writeFileSync(config,JSON.stringify({url,projectId:p.id}),{flag:'wx'});
    temporary.push(config);
    const tools=new ProjectTools(config);
    const call=async(name,args)=>{
      const r=await tools.call(name,args);
      assert.ok(r.ok,JSON.stringify(r.error));
      return r.data;
    };
    const desc=await call('project_describe',{});
    assert.equal(desc.availableTools.length,13);
    const snapshot=p.active_snapshot,codeSnapshot=build.graph_snapshot;
    const stats={name:p.name,snapshot,codeSnapshot,java:data.manifest.analysis_files,counts:data.counts,
      codeFiles:build.metadata.files,nodes:graph.nodes.length,edges:graph.edges.length,
      parseErrors:build.metadata.parseErrors,unresolved:build.metadata.unresolved,semanticValid:data.semantic.validation.conforms};
    assert.ok(stats.semanticValid);
    const maps=app.codegraph.mappings(p,data,'primary',codeSnapshot);
    const guards=data.nodes.filter(n=>n.extraction==='java-guard');
    const targets=new Map(graph.nodes.map(n=>[n.id,n]));
    stats.mappings=maps.length;
    stats.guards=guards.length;
    stats.located=guards.filter(g=>maps.some(m=>m.modelId===g.id&&m.confidence==='exact'&&
      targets.get(m.nodeId).name===g.implementationFacts[0].symbol.split('.').at(-1)&&
      m.from<=m.line&&m.to>=m.line&&m.sourceHash===g.evidence[0].sha256)).length;
    const endpoint=url+'/api/projects/'+p.id+'/agent/bundle?'+new URLSearchParams({snapshot,codeSnapshot});
    const response=await fetch(endpoint);
    assert.equal(response.status,200);
    const zip=join(out,p.id+'.zip');
    writeFileSync(zip,Buffer.from(await response.arrayBuffer()));
    stats.bundle=JSON.parse(execFileSync(process.env.ONTOLOGY_PYTHON||'python3',['-I','-c',`
import sys,hashlib,zipfile,json
z=zipfile.ZipFile(sys.argv[1])
def load(k):return json.loads(z.read('.ontology/'+k))
manifest=load('manifest.json')
assert not manifest['sourceIncluded'] and manifest['snapshot']==sys.argv[2] and manifest['codeSnapshot']==sys.argv[3]
for path,digest in load('sha256.json').items():
 assert hashlib.sha256(z.read('.ontology/'+path)).hexdigest()==digest
for part in load(manifest['contextIndex'])['catalog']:
 overview=load(part['overview'])
 assert len(overview['items'])==part['count']
 assert overview['detail'] in load('sha256.json')
lookups=[]
for kind,items,key in [('business','entities','assertions'),('codegraph','nodes','edges')]:
 ids=load(kind+'/ids.json')
 relations=0
 for part in load(kind+'/index.json'):
  blob=load(part['path'])
  for n in blob[items]:assert ids[n['id']]==part['path']
  for e in blob[key]:
   assert e.get('subject',e.get('source')) in ids and e.get('object',e.get('target')) in ids
   relations+=1
 lookups.append(ids)
 if kind=='codegraph':assert relations==int(sys.argv[4])
for m in load('mappings/business-code.json'):
 assert m['modelId'] in lookups[0] and m['nodeId'] in lookups[1]
print(json.dumps(dict(files=len(z.namelist()),business=len(lookups[0]),code=len(lookups[1]))))
`,zip,snapshot,codeSnapshot,String(graph.edges.length)],{encoding:'utf8'}));
    assert.equal(stats.bundle.code,graph.nodes.length);
    assert.equal(stats.bundle.business,data.semantic.entities.length);
    stats.samples=[];
    for(const spec of samples){
      if(!Object.keys(graph.sources).some(path=>basename(path)===spec.file))continue;
      const key=spec.file.slice(0,-5)+'.'+spec.method;
      const ids=guards.filter(g=>g.implementationFacts[0].symbol===key).map(g=>g.id);
      assert.ok(ids.length,key);
      const hits=await call('ontology_search',{snapshot,query:spec.request,limit:10});
      const hitRank=hits.results.findIndex(n=>ids.includes(n.id))+1;
      assert.ok(hitRank,'未命中目标方法条件 '+key);
      stats.searchChecks??=[];
      for(const [query,suffix] of spec.searchChecks||[]){
        const result=await call('ontology_search',{snapshot,query,limit:5});
        const rank=result.results.findIndex(n=>maps.some(m=>m.modelId===n.id&&m.symbol.endsWith('::'+suffix)))+1;
        assert.ok(rank,query+' 未在前五项命中 '+suffix);
        const directory=await call('context_resolve',{snapshot,codeSnapshot,requirement:query,stage:'development',level:'L0'});
        const contextRank=directory.candidates.findIndex(n=>maps.some(m=>m.modelId===n.id&&m.symbol.endsWith('::'+suffix)))+1;
        assert.ok(contextRank>0&&contextRank<=5,query+' 目录未定位目标符号');
        stats.searchChecks.push({query,suffix,rank,contextRank});
      }
      const options={snapshot,ids,requirement:spec.request};
      const business=await call('ontology_context',options);
      const found=await call('code_search',{query:key,codeSnapshot});
      const node=found.results.find(n=>n.name===spec.method&&basename(n.filePath)===spec.file);
      assert.ok(node,key);
      const nodeId=node.id;
      const reverse=await call('code_symbol',{snapshot,codeSnapshot,nodeId});
      assert.ok(ids.every(id=>reverse.mappings.some(m=>m.modelId===id)));
      const proof=await call('code_evidence',{nodeId,codeSnapshot});
      assert.ok(proof.currentMatchesIndex);
      const impact=await call('code_impact',{codeSnapshot,nodeIds:[nodeId]});
      const near=await call('code_neighbors',{codeSnapshot,nodeId});
      assert.equal(near.snippets,undefined);
      assert.equal(impact.sourceIncluded,false);
      const a=business.assertions.find(a=>a.evidence?.length);
      assert.ok(a,key+' 缺少断言');
      const evidence=await call('ontology_evidence',{snapshot,assertionId:a.id});
      assert.ok(evidence.evidence.length);
      const stages={},automatic={},variants=[];
      const verifyPacket=packet=>{
        assert.equal(packet.manifest.estimatedTokens,estimate(packet));
        assert.ok(estimate(packet)<=3000);
        assert.equal(packet.manifest.snapshot,snapshot);
        assert.equal(packet.manifest.codeSnapshot,codeSnapshot);
        assert.ok(ids.every(id=>packet.entities?.some(n=>n.id===id&&n.branchEffect)),JSON.stringify(packet.entities?.map(n=>n.label)));
        assert.ok(ids.every(id=>packet.mappings.some(m=>m.modelId===id&&m.nodeId===nodeId&&m.currentMatchesIndex)));
        assert.ok(!JSON.stringify(packet).includes(p.path));
      };
      const first=await call('context_resolve',{requirement:spec.request});
      verifyPacket(first);
      const ref={snapshot,codeSnapshot,ids};
      const expanded=await call('context_expand',{...ref,includeSource:true,budgetTokens:10000});
      assert.equal(expanded.code.sources[0].nodeId,nodeId);
      assert.equal(expanded.code.sources[0].currentMatchesIndex,true);
      const packetImpact=await call('context_impact',ref);
      assert.ok(packetImpact.code.nodes.some(n=>n.id===nodeId));
      const catalog=await call('context_resolve',{snapshot,codeSnapshot,level:'L0',requirement:spec.request});
      assert.ok(catalog.candidates.some(n=>ids.includes(n.id)));
      for(const requirement of [spec.request,...(spec.variants||[])]){
        const r=await fetch(url+'/api/projects/'+p.id+'/context/evaluate',{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({snapshot,codeSnapshot,requirement,expectedIds:ids,stage:'development',budgetTokens:3000})});
        const result=await r.json();
        assert.ok(r.ok,JSON.stringify(result));
        verifyPacket(result.packet);
        assert.equal(result.trace.evaluation.coverage,1);
        variants.push({requirement,ms:result.trace.ms,...result.trace.evaluation});
      }
      for(const stage of ['analysis','design','development','testing','review']){
        const auto=await call('context_resolve',{snapshot,codeSnapshot,stage,requirement:spec.request,budgetTokens:3000});
        console.log(spec.name,stage,auto.entities?.map(n=>n.label),estimate(auto));
        verifyPacket(auto);
        automatic[stage]=estimate(auto);
        const packet=await call('development_context',{...options,codeSnapshot,stage});
        assert.ok(estimate(packet)<=3000);
        assert.ok(ids.every(id=>packet.mappings.some(m=>m.modelId===id&&m.nodeId===nodeId&&m.currentMatchesIndex)));
        assert.ok(ids.every(id=>packet.ontology.entities.some(n=>n.id===id&&n.expression&&n.outcome&&n.branchEffect)));
        assert.ok(!JSON.stringify(packet).includes(p.path));
        stages[stage]=estimate(packet);
        if(stage==='development'){
          const f=join(out,p.id+'-'+createHash('sha256').update(key).digest('hex').slice(0,8)+'.json');
          writeFileSync(f,JSON.stringify(packet));
          const download=await fetch(url+'/api/projects/'+p.id+'/codegraph/packet',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...options,ontologySnapshot:snapshot,codeSnapshot,limit:40,stage})});
          assert.deepEqual(await download.json(),packet);
        }
      }
      stats.samples.push({key,hitRank,guards:ids.length,reverse:reverse.totalMappings,stages,automatic,variants});
    }
    console.log(JSON.stringify(stats));
    summary.push(stats);
  }
  assert.equal(summary.flatMap(p=>p.samples).length,samples.length,'需要匹配所有验收样例，每例恰好对应一个工程');
  writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,2));
}finally{await app.close();for(const f of temporary)unlinkSync(f)}
