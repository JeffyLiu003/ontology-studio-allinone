// Bounded OpenCode experiment. All trials are read-only; generated Java is a restricted boolean expression.
import {LLMClient} from '../../server/llm-client.mjs';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {verify} from './guard-check.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,realpathSync,existsSync,unlinkSync} from 'node:fs';
import {join,resolve,basename,sep} from 'node:path';
import {createStudio} from '../../server/index.mjs';
import {knowledgePacket} from '../../server/knowledge-packet.mjs';

const root=resolve(import.meta.dirname,'../..');
const dir=realpathSync(process.argv[2]);
if(!dir.startsWith(realpathSync(join(root,'.runtime/benchmarks'))+sep+'graphs-')||!existsSync(join(dir,'studio.sqlite')))throw Error('仅支持 build-fixture 隔离目录');
const cases=JSON.parse(readFileSync(process.argv[3]||join(import.meta.dirname,'guard-cases.json')));
const groups=process.env.GROUPS_TO_RUN||'ABCDE';
const flash=process.argv.includes('--deepseek-flash');
const model=flash?'deepseek-flash':process.env.LOCAL_MODEL;
const rounds=Number(process.env.BENCH_ROUNDS||1);
if(![1,2,3].includes(rounds))throw Error('轮数无效');
const client=flash?new LLMClient(join(root,'.runtime')):null;
if(flash&&(!client.secret||new URL(client.config.baseUrl).origin!=='https://api.deepseek.com'||groups!=='ADFG'||cases.length!==2||process.argv[3]!=='script/benchmarks/guard-cases.json'||process.env.CONTEXT_BENCH!=='1'))throw Error('Flash 仅限显式受控的双工程实验');
const port=Number(process.env.OLLAMA_PORT||11434);
if(!/^[ABCDEFG]{1,7}$/.test(groups)||!model||model.includes('/')||model.includes('cloud')||!Number.isInteger(port))throw Error('请指定本地 LOCAL_MODEL 及有效分组');
const app=createStudio({runtime:dir,noSeed:true});
const out=mkdtempSync(join(dir,'comparison-'));
console.log('Report:',out);
const listen=async server=>{
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  return 'http://127.0.0.1:'+server.address().port;
};
const url=await listen(app.server);
const reports=[];
let remaining=Number(process.env.FLASH_LIMIT||0);
if(flash&&(!Number.isInteger(remaining)||remaining<1||remaining>120))throw Error('必须指定 FLASH_LIMIT');
const run=promisify(execFile);
async function trial(spec,p,b,data,graph,group,round){
  const nonce=randomBytes(24).toString('hex');
  const runDir=flash?realpathSync(tmpdir()):out;
  const cwd=mkdtempSync(join(runDir,group+'-'));
  const id=spec.name+'-'+group,requests=[],tools=[];
  const save=flash?join(out,basename(cwd)):cwd;
  if(flash)mkdirSync(save);
  const config=join(p.path,'.ontology-evaluation-'+basename(cwd)+'.json');
  let bound=false;
  const proxy=createServer(async(req,res)=>{
    if(req.headers.authorization!=='Bearer '+nonce||req.method!=='POST'||req.url!=='/v1/chat/completions'||requests.length>=5)return res.writeHead(400).end();
    const started=performance.now(),record={};
    requests.push(record);
    try{
      let raw='';for await(const bytes of req)raw+=bytes;
      const body=JSON.parse(raw);
      if(body.model!==model)throw Error('模型不匹配');
      const payload={...body,stream:true,temperature:0,max_tokens:512,stream_options:{include_usage:true},
        ...(flash?{thinking:{type:'disabled'}}:{think:false,reasoning_effort:'none'})};
      const headers={'Content-Type':'application/json'};
      let wire=JSON.stringify(payload);
      if(flash){
        wire=wire.replaceAll(cwd,'.').replaceAll(cwd.replace(/^\/private/,''),'.')
          .replaceAll(root,'/platform').replaceAll(process.env.HOME,'/home/user')
          .replace(/\/(?:private\/)?var\/folders\/[^\s"\\]+/g,'/workspace');
        if(/\/Users\/|sk-[\w-]{16,}|BEGIN PRIVATE KEY/i.test(wire)||wire.length>90000)throw Error('外发检查未通过');
        if(remaining<=0)throw Error('已达本次总请求上限');
        remaining--;
        writeFileSync(join(out,'remaining.txt'),String(remaining));
        headers.Authorization='Bearer '+client.secret;
      }
      const r=await fetch(flash?'https://api.deepseek.com/chat/completions':'http://127.0.0.1:'+port+'/v1/chat/completions',
        {method:'POST',redirect:'error',headers,signal:AbortSignal.timeout(120000),body:wire});
      record.status=r.status;
      res.writeHead(r.status,{'Content-Type':r.headers.get('content-type')||'application/json'});
      let buffer='';
      for await(const chunk of r.body){
        buffer+=Buffer.from(chunk).toString();
        const lines=buffer.split('\n');buffer=lines.pop();
        for(const line of lines)if(line.startsWith('data: ')){
          try{const x=JSON.parse(line.slice(6));if(x.model)record.model=x.model;
            if(x.usage)record.usage=x.usage;
            if(x.choices?.[0]?.delta?.tool_calls)record.tool=true;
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
      options:{baseURL,apiKey:nonce,maxRetries:0},models:{[model]:{name:'Local',limit:{context:16384,output:1024}}}}},
      model:'bench/'+model,agent:{verify:{description:'Local read-only Java development',mode:'primary',steps:5,
        permission:{'*':'deny',read:'allow',glob:'allow',grep:'allow','ontology*':'allow'}}}};
    if(flash)cfg.agent.verify.permission={'*':'deny',read:{'*':'deny',[spec.file]:'allow',[join(cwd,spec.file)]:'allow'},
      ...(group==='D'?{ontology_development_context:'allow',ontology_project_describe:'allow'}:group==='F'?{ontology_context_resolve:'allow',ontology_project_describe:'allow'}:{})};
    const allowed={B:'ontology',C:'code',D:'legacy',F:'context'}[group];
    const codeSnapshot=b.graph_snapshot,snapshot=p.active_snapshot;
    const args={snapshot,codeSnapshot,ids:data.nodes.filter(n=>n.extraction==='java-guard'&&n.implementationFacts[0].symbol===spec.file.slice(0,-5)+'.'+spec.method).map(n=>n.id),requirement:spec.request};
    if(!args.ids.length)throw Error('没有方法条件 '+spec.name);
    const binding={url,projectId:p.id};
    if(allowed){writeFileSync(config,JSON.stringify(binding),{flag:'wx'});bound=true}
    let help='';
    if(allowed){
      cfg.mcp={servers:{ontology:{type:'local',codemode:false,command:[process.execPath,join(root,'skills/ontology-context-init/mcp/server.mjs'),'--config',config,'--scope',allowed]}}};
      const recommended=group==='F'?['context_resolve',{requirement:spec.request,stage:'development'}]:group==='B'?['ontology_context',{snapshot,ids:args.ids,requirement:args.requirement}]:
        group==='C'?['code_search',{query:spec.file.slice(0,-5)+'.'+spec.method,codeSnapshot}]:['development_context',args];
      help='可通过 MCP 自主查询。版本已固定。建议先调用 '+recommended[0]+'，参数 '+JSON.stringify(recommended[1]);
    }
    const taskStart=performance.now();
    if(group==='G'){
      const r=await fetch(url+'/api/projects/'+p.id+'/context/resolve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requirement:spec.request,stage:'development'})});
      const {packet}=await r.json();
      if(packet?.manifest.snapshot!==snapshot||packet.manifest.codeSnapshot!==codeSnapshot||packet.manifest.level!=='L1')throw Error('上下文版本或层级错误');
      writeFileSync(join(cwd,'knowledge.json'),JSON.stringify(packet));
    }
    if(group==='E'){
      const input={...args,ontologySnapshot:snapshot};
      const packet=knowledgePacket(data,input,app.codegraph.joint(p,data,input));
      writeFileSync(join(cwd,'knowledge.json'),JSON.stringify(packet));
      help='可读取 knowledge.json 了解相关本体和代码关系。';
    }
    writeFileSync(join(cwd,'opencode.json'),JSON.stringify(cfg));
    if(process.env.CONTEXT_BENCH==='1'){
      help=group==='A'?'先用 read 读取目标文件作为依据。':group==='G'?'以附加的 knowledge.json 为依据。':help.replace('可通过 MCP 自主查询。版本已固定。建议先调用 ','先通过 MCP 查询作为依据，调用 ');
    }
    if(flash){
      help=group==='A'?'请调用一次 read，filePath 只填相对文件名 '+spec.file+'。':group==='G'?'请直接依据附件，不调用工具。':help+'。仅调用上述工具一次，版本参数已经提供，不调用其他工具。';
      help+='不要拼接绝对路径。获取依据后直接给出代码。';
    }
    const prompt=spec.request+' 参照 '+spec.file+' 中 '+spec.method+' 的源码。'+help+
      ' 枚举 '+spec.enumType+' 值为 '+spec.states.join(',')+'。实现 boolean eligible('+spec.enumType+' status)，仅输出一条 Java return 语句。仅用 status、'+spec.enumType+'.枚举值、==、!=、&&、||、括号。不要写入文件。';
    const env={...process.env,PWD:cwd,OPENCODE_DISABLE_DEFAULT_PLUGINS:'true',OPENCODE_DISABLE_MODELS_FETCH:'true'};
    const files=group==='G'||group==='E'&&process.env.ATTACH_JSON==='1'?['--file',join(cwd,'knowledge.json')]:[];
    const pending=run('opencode',['run',...files,'--standalone','--agent','verify','--model',cfg.model,'--title','Local Java check','--format','json',prompt],
      {cwd,env,timeout:240000,maxBuffer:4000000});
    pending.child.stdin.end();
    const response=await pending.catch(e=>({stdout:e.stdout||'',error:e.killed?'TIMEOUT':'CLI_ERROR',stderr:e.stderr}));
    const rows=response.stdout.split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
    for(const x of rows)if(x.part?.tool)tools.push({name:x.part.tool,status:x.part.state?.status});
    const answer=rows.filter(x=>x.type==='text').at(-1)?.part?.text||'';
    const responseMs=Math.round(performance.now()-taskStart);
    const check=verify(spec,answer,cwd);
    const summary={id,round,responseMs,attached:!!files.length,trial:basename(cwd),snapshot,codeSnapshot,model,tools,requests,elapsedMs:Math.round(performance.now()-taskStart),
      error:response.error||rows.find(x=>x.type==='error')?.error?.name,check};
    writeFileSync(join(save,'diagnostic.txt'),JSON.stringify({errors:rows.filter(x=>x.type==='error'),answer,stderr:response.stderr?.slice(-600)}));
    console.log(JSON.stringify({id,tools,check,calls:requests.length,error:summary.error,elapsedMs:summary.elapsedMs}));
    reports.push(summary);
    writeFileSync(join(out,'report.json'),JSON.stringify(reports,null,2));
  }finally{proxy.closeAllConnections();proxy.close();if(bound)unlinkSync(config);if(flash)for(const name of [spec.file,'knowledge.json','opencode.json','Check.java','Check.class','Check$'+spec.enumType+'.class']){const f=join(cwd,name);if(existsSync(f))unlinkSync(f)}}
}
try{
  for(let round=1;round<=rounds;round++)for(const spec of cases){
    if(process.env.CASE_NAME&&process.env.CASE_NAME!==spec.name)continue;
    const match=app.store.projects().filter(p=>Object.keys(app.codegraph.graph(p).graph.sources).some(f=>basename(f)===spec.file));
    if(match.length!==1)throw Error('样例文件需要唯一匹配一个隔离工程');
    const p=match[0];
    if(!realpathSync(p.path).startsWith(dir+sep+'input-')||basename(spec.file)!==spec.file||!spec.file.endsWith('.java'))throw Error('非隔离输入');
    const {graph,build}=app.codegraph.graph(p);
    const data=app.workbench.data(p);
    const rotated=groups.slice(round-1)+groups.slice(0,round-1);
    for(const group of process.env.CONTEXT_BENCH==='1'&&cases.indexOf(spec)%2?[...rotated].reverse():rotated){
      await trial(spec,p,build,data,graph,group,round);
      if(flash&&(!reports.at(-1).requests.length||reports.at(-1).requests.some(r=>!r.usage)))throw Error('缺失真实用量，停止实验');
    }
  }
}finally{await app.close()}
