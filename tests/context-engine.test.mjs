import test from 'node:test';
import assert from 'node:assert/strict';
import {compose} from '../server/context/packet.mjs';
import {plan,rank,roots,scoreQuery} from '../server/context/retriever.mjs';
import {estimate} from '../server/knowledge-packet.mjs';
import {ContextEngine} from '../server/context/engine.mjs';

const anchor={path:'inventory/Stock.java',line:7,sha256:'f'.repeat(64)};
const rule={type:'M3',label:'检查库存',evidence:[anchor],expression:'qty < 0',outcome:{kind:'THROW',when:true,exception:'InvalidQuantity'},
  implementationFacts:[{signature:'Stock.take(int)',symbol:'Stock.take',line:5}]};
const entities=[{...rule,id:'negative'},{...rule,id:'empty',label:'缺货',expression:'qty == 0'},
  {...rule,id:'discarded',reviewStatus:'rejected'},{...rule,id:'other',label:'仓位',evidence:[{...anchor,path:'other/Stock.java'}]}];
const data={project:{id:'local'},snapshot:{id:'s'},nodes:entities,semantic:{entities,assertions:[],validation:{findings:[]}}};
const options={stage:'development',level:'L1',budgetTokens:3000,topK:8};
const scope={projectId:'local',snapshot:'s'};
test('A non-banking method keeps sibling guards, excludes rejected and foreign guards, and interns repeated facts',()=>{
  const hits=rank(data,[],plan('检查库存','development'));
  const ids=roots(data,[],hits);
  assert.deepEqual(ids,['negative','empty']);
  const pack=compose(data,scope,options,hits,ids);
  assert.equal(pack.evidence.length,1);
  assert.equal(pack.facts.length,1);
  assert.equal(pack.entities.length,2);
  assert.deepEqual(pack.entities[1].factRefs,[0]);
  assert.equal(pack.entities[1].expression,'qty == 0');
  assert.equal(estimate(pack),pack.manifest.estimatedTokens);
  assert.deepEqual(scoreQuery(hits,['empty','negative'],ids),{ranks:[0,1],recall5:.5,recall10:.5,reciprocalRank:1,coverage:1});
});

test('A small budget cannot silently trim required clauses; catalogs count all omissions',()=>{
  const long={...data,semantic:{...data.semantic,entities:[{...rule,id:'a',expression:'big'.repeat(1500)}]}};
  assert.throws(()=>compose(long,scope,{...options,budgetTokens:1000},[],['a']),{status:422});
  const packet=compose(data,scope,{...options,level:'L0',topK:1},entities,['negative']);
  assert.equal(packet.candidates.length,1);
  assert.equal(packet.manifest.omitted.candidates,3);
  assert.equal(packet.manifest.truncated,true);
  assert.equal(packet.entities,undefined);
});

test('A context request cannot guess among code versions, and ontology-only requests can still proceed',()=>{
  const graph={builds:()=>['first','second'].map(graph_snapshot=>({graph_snapshot,material_id:'primary'}))};
  const engine=new ContextEngine({db:{exec(){}},one:()=>null},{data:()=>data},graph);
  const args={requirement:'检查库存'};
  assert.throws(()=>engine.resolve(data.project,'resolve',args,{}),{status:409});
  assert.throws(()=>engine.resolve(data.project,'expand',{snapshot:'s',ids:['empty'],includeSource:true},{}),{status:409});
  const ontology=engine.resolve(data.project,'resolve',{...args,useCode:false},{});
  assert.equal(ontology.packet.entities.length,2);
  assert.equal(ontology.packet.manifest.codeSnapshot,undefined);
});

test('Automatic overflow returns an explicit directory only, manual selection fails closed',()=>{
  const large={...data,semantic:{...data.semantic,entities:[{...rule,id:'one',expression:'a'.repeat(4000)}]}};
  const engine=new ContextEngine({db:{exec(){}},one:()=>null},{data:()=>large},{});
  const options={requirement:'检查库存',useCode:false,budgetTokens:1000};
  const {packet}=engine.resolve(data.project,'resolve',options,{});
  assert.equal(packet.manifest.status,'budget_exceeded');
  assert.equal(packet.manifest.level,'L0');
  assert.equal(packet.candidates[0].id,'one');
  assert.equal(packet.entities,undefined);
  assert.throws(()=>engine.resolve(data.project,'resolve',{...options,ids:['one']},{}),{status:422});
});
