import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {searchModels} from '../server/agent-query.mjs';
import {codingContext} from '../server/coding-context.mjs';
import {semanticModel} from '../server/semantic.mjs';
import {knowledgePacket,estimate} from '../server/knowledge-packet.mjs';
import {matchSymbols} from '../server/symbol-mapping.mjs';
import {offlineBundle,archive} from '../server/offline-bundle.mjs';
import {validateModels} from '../server/model-validation.mjs';
import {toolCatalog} from '../skills/ontology-context-init/mcp/project-tools.mjs';

const python=process.env.ONTOLOGY_PYTHON||'python3';
const source='class Example {\n void run() {\n if (!ok) throw new Rejected();\n }\n void unrelated() {}\n}';
const path='Example.java',sha256=createHash('sha256').update(source).digest('hex');
const evidence=[{path,line:3,sha256,excerpt:'DO_NOT_EXPORT_THIS_SOURCE'}];
const graph={metadata:{snapshotId:'abc'},sources:{[path]:source},nodes:[
  {id:'run',filePath:path,name:'run',startLine:2,endLine:4,signature:'void ()',kind:'method'},
  {id:'unrelated',filePath:path,name:'unrelated',startLine:5,endLine:5,kind:'method'}
],edges:[{source:'run',target:'unrelated',kind:'calls'}]};
function fixture(){
  const data={project:{id:'p',path:'/local/private'},snapshot:{id:'s'},manifest:{},nodes:[
    {id:'A',model:'M2',context:'one',label:'办理',appliedRules:['R'],evidence},
    {id:'R',model:'M3',context:'one',label:'授权规则',expression:'!ok',outcome:{when:true,kind:'THROW',exception:'Rejected'},evidence},
    ...Array.from({length:60},(_,i)=>({id:'test'+i,label:i%2?'清算规则':'利息计算',model:'M3',context:'one',description:'test'.repeat(90)}))
  ],edges:Array.from({length:60},(_,i)=>({source:'A',target:'test'+i,label:'相关'}))};
  data.semantic=semanticModel(data);
  return data;
}

test('Natural Chinese and English domain queries distinguish related intents',()=>{
  const d=fixture();
  assert.equal(searchModels(d,{query:'支付批量清算，单笔失败不影响其他记录'}).results[0].label,'清算规则');
  assert.equal(searchModels(d,{query:'interest'}).results[0].label,'利息计算');
  assert.equal(searchModels(d,{query:'xyz999'}).results.length,0);
});
test('Budgeted results preserve rule polarity, prioritize the requested topic and disclose omissions',()=>{
  const data=fixture(),input={ids:['R','A'],depth:2,format:'compact',requirement:'清算',budgetTokens:1500};
  const a=codingContext(data,input),b=codingContext(data,{...input,requirement:'利息'});
  assert.ok(a.manifest.truncated && a.manifest.omitted.entities>0);
  assert.equal(a.entities.find(x=>x.id==='R').expression,'!ok');
  assert.equal(a.entities.find(x=>x.id==='R').outcome.kind,'THROW');
  assert.ok(a.entities.some(x=>x.label==='清算规则'));
  assert.ok(b.entities.some(x=>x.label==='利息计算'));
  assert.notDeepEqual(a.entities,b.entities);
  assert.ok(estimate(a)<=1500);
  assert.doesNotMatch(JSON.stringify(a),/DO_NOT_EXPORT_THIS_SOURCE|local\/private/);
  assert.throws(()=>codingContext(data,{...input,budgetTokens:20}));
  assert.throws(()=>codingContext(data,{...input,ids:['other']}));
  assert.throws(()=>codingContext(data,{...input,ids:data.nodes.slice(0,18).map(n=>n.id)}),/预算/);
});
test('Mappings keep exact spans and reject mismatched versions of source and material',()=>{
  const d=fixture(),links=matchSymbols(d,graph);
  assert.ok(links.length);
  assert.ok(links.every(m=>m.nodeId==='run'&&m.confidence==='exact'&&m.signature==='void ()'));
  assert.equal(matchSymbols(d,graph,'foreign').length,0);
  assert.equal(matchSymbols(d,{...graph,sources:{[path]:source+'\n'}}).length,0);
  const joint=knowledgePacket(d,{ids:['R'],requirement:'授权',budgetTokens:2000},{codeSnapshot:'abc',materialId:'primary',
    code:{...graph,total:2},mappings:links.filter(l=>l.modelId==='R')});
  assert.equal(joint.mappings[0].nodeId,'run');
  assert.ok(!JSON.stringify(joint).includes('DO_NOT_EXPORT_THIS_SOURCE'));
});
test('Offline ZIP shards resolve both graph IDs without source, absolute roots or agent credentials',async()=>{
  const data=fixture();
  const files=offlineBundle(data,graph,matchSymbols(data,graph));
  const manifest=JSON.parse(files['manifest.json']),lookup=JSON.parse(files['business/ids.json']);
  assert.equal(manifest.codeSnapshot,'abc');
  assert.equal(JSON.parse(files[lookup.R]).entities.find(n=>n.id==='R').expression,'!ok');
  assert.ok(files[JSON.parse(files['codegraph/ids.json']).run]);
  assert.ok(JSON.parse(files['mappings/business-code.json']).length);
  assert.doesNotMatch(JSON.stringify(files),/DO_NOT_EXPORT_THIS_SOURCE|local\/private/);
  for(const [k,v] of Object.entries(JSON.parse(files['sha256.json'])))assert.equal(createHash('sha256').update(files[k]).digest('hex'),v);
  const bytes=await archive(files,python);
  execFileSync(python,['-I','-c','import zipfile,sys,io; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip()==None and ".ontology/manifest.json" in z.namelist()'],{input:bytes});
});
test('Generic service in a nested project yields guards, transaction scope, downstream calls and validated contracts',t=>{
  const dir=mkdtempSync(join(tmpdir(),'p0-generic-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const repo=join(dir,'repo'),base=join(repo,'backend','quota-service','src','main','java','demo');
  mkdirSync(base,{recursive:true});
  writeFileSync(join(base,'FeeCalculator.java'),`package demo;
public final class FeeCalculator {
    public BigDecimal fee(BigDecimal price) {
        BigDecimal value = price.setScale(2, RoundingMode.HALF_UP);
        return value;
    }
}`);
  writeFileSync(join(base,'QuotaService.java'),`package demo;
@Service
@Transactional
public class QuotaService {
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public int adjust(int delta) {
        // if (delta == 10) throw new Phantom();
        String note = "if (true) return 1;";
        if (delta < 0) {
           if (delta == -5) throw new IllegalArgumentException("LOW_LIMIT");
           return 0;
        } else { return gatewayClient.reserve(delta); }
    }
}`);
  writeFileSync(join(base,'QuotaController.java'),`package demo;
@RestController
@RequestMapping(path="/quota")
public class QuotaController {
    private final QuotaService service;
    @PostMapping(value="/adjust")
    public int post(int delta) {return service.adjust(delta);}
    @GetMapping("/summary")
    public int summary() {return 1;}
}`);
  execFileSync(python,['-I','analyzer/worker.py',repo,join(dir,'run'),'Generic'],{env:{...process.env,ONTOLOGY_MODELING_METHOD:'eleven'}});
  const d=JSON.parse(readFileSync(join(dir,'run/artifacts/ontology-data.json')));
  assert.ok(validateModels({...d,project:{modeling_method:'eleven'}}).valid);
  const calculator=d.nodes.find(n=>n.declaredClass==='FeeCalculator');
  assert.equal(calculator.evidence[0].line,2);
  assert.match(calculator.implementationFacts[0].calculations[0],/setScale/);
  const guards=d.nodes.filter(n=>n.extraction==='java-guard');
  assert.equal(guards.length,3);
  const guard=guards.find(n=>n.outcome.code==='LOW_LIMIT');
  assert.equal(guard.expression,'delta == -5');
  assert.equal(guard.branchPath.length,2);
  assert.equal(guard.implementationFacts[0].transaction.propagation,'REQUIRES_NEW');
  assert.deepEqual(guard.implementationFacts[0].outboundCalls,['gatewayClient.reserve']);
  assert.equal(guard.evidence[0].line,10);
  assert.equal(guards.find(n=>n.outcome.value?.includes('reserve')).outcome.when,false);
  const b=d.nodes.find(n=>n.model==='M2'&&n.endpoint.method==='POST');
  assert.equal(b.endpoint.path,'/quota/adjust');
  assert.ok(b.appliedRules.includes(guard.id));
});
test('MCP budget and stage controls are discoverable and remain restricted to context tools',()=>{
  const all=toolCatalog({ontology:true,codegraph:true});
  assert.deepEqual(all.filter(t=>t.inputSchema.properties.budgetTokens).map(t=>t.name),['ontology_context','development_context','context_resolve','context_expand','context_impact']);
});

import {verify} from '../script/benchmarks/guard-check.mjs';
test('Guard scoring isolates Java from prose and rejects incomplete or conflicting answers',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'guard-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const spec={enumType:'QuotaState',states:['FIRST','SECOND'],expected:['FIRST']};
  assert.equal(verify(spec,'已有逻辑 return Other.ERROR; 下面的 Java return 语句\nreturn status == QuotaState.FIRST;',cwd).passed,true);
  assert.equal(verify(spec,'return status == QuotaState.FIRST',cwd).passed,false);
  assert.equal(verify(spec,'return true; return status == QuotaState.FIRST;',cwd).passed,false);
  assert.equal(verify(spec,'return status == QuotaState.SECOND;',cwd).passed,false);
});
