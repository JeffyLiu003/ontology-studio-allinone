// Local, bounded OpenCode experiment. All trials are read-only; generated Java is a restricted boolean expression.
import {createServer} from 'node:http';
import {verify} from './guard-check.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync,readFileSync,writeFileSync,realpathSync,existsSync,unlinkSync} from 'node:fs';
import {join,resolve,basename,sep} from 'node:path';
import {createStudio} from '../../server/index.mjs';
import {knowledgePacket} from '../../server/knowledge-packet.mjs';

const root=resolve(import.meta.dirname,'../..');
const dir=realpathSync(process.argv[2]);
if(!dir.startsWith(realpathSync(join(root,'.runtime/benchmarks'))+sep+'graphs-')||!existsSync(join(dir,'studio.sqlite')))throw Error('仅支持 build-fixture 隔离目录');
const cases=JSON.parse(readFileSync(process.argv[3]||join(import.meta.dirname,'guard-cases.json')));
const groups=process.env.GROUPS_TO_RUN||'ABCDE';
const model=process.env.LOCAL_MODEL;
const port=Number(process.env.OLLAMA_PORT||11434);
if(!/^[ABCDE]{1,5}$/.test(groups)||!model||model.includes('/')||model.includes('cloud')||!Number.isInteger(port))throw Error('请指定本地 LOCAL_MODEL 及有效分组');
const app=createStudio({runtime:dir,noSeed:true});
const out=mkdtempSync(join(dir,'comparison-'));
console.log('Report:',out);
const listen=async server=>{
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  return 'http://127.0.0.1:'+server.address().port;
};
const url=await listen(app.server);
const reports=[];
const run=promisify(execFile);
async function trial(spec,p,b,data,graph,group){
  const cwd=mkdtempSync(join(out,group+'-'));
  const id=spec.name+'-'+group,requests=[],tools=[];
  const config=join(p.path,'.ontology-evaluation-'+basename(cwd)+'.json');
  let bound=false;
  const proxy=createServer(async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||requests.length>=5)return res.writeHead(400).end();
    const started=performance.now(),record={};
    requests.push(record);
    try{
      let raw='';for await(const bytes of req)raw+=bytes;
      const body=JSON.parse(raw);
      if(body.model!==model)throw Error('模型不匹配');
      const r=await fetch('http://127.0.0.1:'+port+'/v1/chat/completions',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(120000),
        body:JSON.stringify({...body,stream:true,think:false,reasoning_effort:'none',temperature:0,max_tokens:512,stream_options:{include_usage:true}})});
      record.status=r.status;
      res.writeHead(r.status,{'Content-Type':r.headers.get('content-type')||'application/json'});
      let buffer='';
      for await(const chunk of r.body){
        buffer+=Buffer.from(chunk).toString();
        const lines=buffer.split('\n');buffer=lines.pop();
        for(const line of lines)if(line.startsWith('data: ')){
          try{const x=JSON.parse(line.slice(6));if(x.usage)record.usage=x.usage;
            if(x.choices?.[0]?.delta?.content)record.firstContentMs??=Math.round(performance.now()-started);
          }catch{}
        }
        res.write(chunk);
      }
      res.end();
    }catch(e){record.error=e.message;res.end()}
    finally{record.ms=Math.round(performance.now()-started)}
  });
  const baseURL=await listen(proxy)+'/v1';
  try{
    const matches=Object.keys(graph.sources).filter(f=>basename(f)===spec.file);
    if(matches.length!==1)throw Error('同名文件无法唯一定位');
    const [path]=matches;
    writeFileSync(join(cwd,spec.file),graph.sources[path]);
    const cfg={enabled_providers:['bench'],provider:{bench:{npm:'@ai-sdk/openai-compatible',
      options:{baseURL,apiKey:'local',maxRetries:0},models:{[model]:{name:'Local',limit:{context:16384,output:1024}}}}},
      model:'bench/'+model,agent:{verify:{description:'Local read-only Java development',mode:'primary',steps:5,
        permission:{'*':'deny',read:'allow',glob:'allow',grep:'allow','ontology*':'allow'}}}};
    const allowed={B:'ontology',C:'code',D:'both'}[group];
    const codeSnapshot=b.graph_snapshot,snapshot=p.active_snapshot;
    const args={snapshot,codeSnapshot,ids:data.nodes.filter(n=>n.extraction==='java-guard'&&n.implementationFacts[0].symbol===spec.file.slice(0,-5)+'.'+spec.method).map(n=>n.id),requirement:spec.request};
    if(!args.ids.length)throw Error('没有方法条件 '+spec.name);
    const binding={url,projectId:p.id};
    if(allowed){writeFileSync(config,JSON.stringify(binding),{flag:'wx'});bound=true}
    let help='';
    if(allowed){
      cfg.mcp={servers:{ontology:{type:'local',codemode:false,command:[process.execPath,join(root,'skills/ontology-context-init/mcp/server.mjs'),'--config',config,'--scope',allowed]}}};
      const recommended=group==='B'?['ontology_context',{snapshot,ids:args.ids,requirement:args.requirement}]:
        group==='C'?['code_search',{query:spec.file.slice(0,-5)+'.'+spec.method,codeSnapshot}]:['development_context',args];
      help='可通过 MCP 自主查询。版本已固定。建议先调用 '+recommended[0]+'，参数 '+JSON.stringify(recommended[1]);
    }
    if(group==='E'){
      const input={...args,ontologySnapshot:snapshot};
      const packet=knowledgePacket(data,input,app.codegraph.joint(p,data,input));
      writeFileSync(join(cwd,'knowledge.json'),JSON.stringify(packet));
      help='可读取 knowledge.json 了解相关本体和代码关系。';
    }
    writeFileSync(join(cwd,'opencode.json'),JSON.stringify(cfg));
    const prompt=spec.request+' 参照 '+spec.file+' 中 '+spec.method+' 的源码。'+help+
      ' 枚举 '+spec.enumType+' 值为 '+spec.states.join(',')+'。实现 boolean eligible('+spec.enumType+' status)，仅输出一条 Java return 语句。仅用 status、'+spec.enumType+'.枚举值、==、!=、&&、||、括号。不要写入文件。';
    const started=performance.now();
    const env={...process.env,PWD:cwd,OPENCODE_DISABLE_DEFAULT_PLUGINS:'true',OPENCODE_DISABLE_MODELS_FETCH:'true'};
    const files=group==='E'&&process.env.ATTACH_JSON==='1'?['--file',join(cwd,'knowledge.json')]:[];
    const pending=run('opencode',['run',...files,'--standalone','--agent','verify','--model',cfg.model,'--title','Local Java check','--format','json',prompt],
      {cwd,env,timeout:240000,maxBuffer:4000000});
    pending.child.stdin.end();
    const response=await pending.catch(e=>({stdout:e.stdout||'',error:e.killed?'TIMEOUT':'CLI_ERROR',stderr:e.stderr}));
    const rows=response.stdout.split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
    for(const x of rows)if(x.part?.tool)tools.push({name:x.part.tool,status:x.part.state?.status});
    const answer=rows.filter(x=>x.type==='text').at(-1)?.part?.text||'';
    const check=verify(spec,answer,cwd);
    const summary={id,attached:!!files.length,trial:basename(cwd),snapshot,codeSnapshot,model,tools,requests,elapsedMs:Math.round(performance.now()-started),
      error:response.error||rows.find(x=>x.type==='error')?.error?.name,check};
    writeFileSync(join(cwd,'diagnostic.txt'),JSON.stringify({errors:rows.filter(x=>x.type==='error'),answer,stderr:response.stderr?.slice(-600)}));
    console.log(JSON.stringify({id,tools,check,calls:requests.length,error:summary.error,elapsedMs:summary.elapsedMs}));
    reports.push(summary);
    writeFileSync(join(out,'report.json'),JSON.stringify(reports,null,2));
  }finally{proxy.closeAllConnections();proxy.close();if(bound)unlinkSync(config)}
}
try{
  for(const spec of cases){
    if(process.env.CASE_NAME&&process.env.CASE_NAME!==spec.name)continue;
    const match=app.store.projects().filter(p=>Object.keys(app.codegraph.graph(p).graph.sources).some(f=>basename(f)===spec.file));
    if(match.length!==1)throw Error('样例文件需要唯一匹配一个隔离工程');
    const p=match[0];
    if(!realpathSync(p.path).startsWith(dir+sep+'input-')||basename(spec.file)!==spec.file||!spec.file.endsWith('.java'))throw Error('非隔离输入');
    const {graph,build}=app.codegraph.graph(p);
    const data=app.workbench.data(p);
    for(const group of groups)await trial(spec,p,build,data,graph,group);
  }
}finally{await app.close()}
