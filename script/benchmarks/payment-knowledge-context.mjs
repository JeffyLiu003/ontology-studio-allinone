import {appendFileSync} from 'node:fs';
const group='__GROUP__',phase=process.argv[2],base='http://127.0.0.1:45991/api/projects/repo_aec11ca101c04539',start=performance.now();let result;
const get=async(path,body)=>{const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});const d=await r.json();if(!r.ok)throw Error(d.error||'Local query failed');return d};
if(process.argv.length!==3)throw Error('Only exact fixed query commands are allowed');
if(group==='A')throw Error('Knowledge tools unavailable in source-only arm');
if(phase==='ontology'){const d=await get('/coding-context?snapshot=snapshot_04b269a2edbe4e7b',{ids:['primary:payment_PaymentOrderController_settle','primary:RULE-PAYMENT-SETTLE','primary:MI-payment_PaymentOrderController_settle'],requirement:'批量清算逐笔隔离失败，沿用既有状态和幂等约束',depth:1});delete d.manifest.repository;result={manifest:d.manifest,entities:d.entities,assertions:d.assertions,findings:d.findings,notice:'知识为draft；不是业务批准，需核对源码与测试。'}}
else if(phase==='codegraph'&&group==='C'){const d=await get('/codegraph/context',{codeSnapshot:'d37172a1c3a57c88',nodeIds:['class:643074a10827f971d549b382bcd1237c'],hops:1});result={version:d.metadata.snapshotId,nodes:d.nodes,edges:d.edges,total:d.total,truncated:d.truncated,notice:d.notice}}
else if(phase==='symbols'&&group==='C'){const d=await get('/codegraph/view?codeSnapshot=d37172a1c3a57c88&level=symbol&scope=services/payment-service&grouping=details&kinds=class,interface,enum,file');result={version:d.metadata.snapshotId,nodes:d.nodes,total:d.total,notice:'支付模块类型与文件位置元数据，不含源码。无类型节点不证明不存在，可核对文件路径。'}}
else throw Error('Knowledge tool not available for this arm');
const text=JSON.stringify(result);appendFileSync('../queries.jsonl',JSON.stringify({time:new Date().toISOString(),phase,query:process.argv[3],ms:performance.now()-start,chars:text.length})+'\n');console.log(text);
