import {knowledgePacket} from './knowledge-packet.mjs';
import {matchSymbols} from './symbol-mapping.mjs';
import {partitionedPage} from './codegraph/codegraph-partitions.mjs';
import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,statSync,realpathSync,lstatSync,rmSync} from 'node:fs';
import {resolve,join,dirname,relative,sep,delimiter} from 'node:path';
import {homedir} from 'node:os';
import {createHash} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {uid} from './store.mjs';
import {exportSnapshot} from './codegraph/codegraph-export.mjs';
import {graphPage,searchGraph,nodeDetail,LIMITS} from './codegraph/codegraph-query.mjs';
import {codingContext} from './coding-context.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const bad=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const parse=row=>row?{...row,metadata:JSON.parse(row.metadata),input_manifest:JSON.parse(row.input_manifest)}:null;
const SKIP=new Set(['.git','.codegraph','.runtime','node_modules','target','build','dist','vendor','venv','__pycache__','ontology','yaml','.venv']);
const SOURCE=/\.(java|kt|kts|scala|js|jsx|mjs|cjs|ts|tsx|mts|cts|py|go|rs|c|h|cc|cpp|hpp|cs|rb|php|swift|m|mm|sql|xml|json|ya?ml|vue|svelte|html|css|sh|cob|cbl|cpy)$/i;
const key=id=>/^[A-Za-z0-9][A-Za-z0-9_:-]{0,160}$/.test(id);
function filePath(root,file){const path=resolve(root,file);if(!file||file.includes('\\')||file.split('/').some(s=>s==='.'||s==='..')||!path.startsWith(root+sep))bad('源码路径无效');return path}

export class CodegraphPlatform{
 constructor({store,root,runtime,python,workbench,builder}){
  runtime=realpathSync(runtime);Object.assign(this,{store,root,runtime,python,workbench,builder});this.directory=join(runtime,'codegraph');mkdirSync(this.directory,{recursive:true});this.pending=Promise.resolve();this.closed=false;this.active=null;this.cache=new Map();
  store.db.exec(`CREATE TABLE IF NOT EXISTS code_builds(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,material_id TEXT NOT NULL,job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,graph_snapshot TEXT NOT NULL,workspace TEXT NOT NULL,repository TEXT NOT NULL,source_digest TEXT NOT NULL,metadata TEXT NOT NULL,input_manifest TEXT NOT NULL,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS code_links(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,ontology_snapshot TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,material_id TEXT NOT NULL,code_snapshot TEXT NOT NULL,model_id TEXT NOT NULL,node_id TEXT NOT NULL,path TEXT NOT NULL,source_hash TEXT NOT NULL,status TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(project_id,ontology_snapshot,material_id,code_snapshot,model_id,node_id));`);
  store.run("UPDATE jobs SET status='failed',stage='代码图谱构建中断',error='服务重启，保留已有图谱；可重新发起构建',finished_at=? WHERE job_mode='codegraph' AND status IN ('queued','running')",new Date().toISOString());
 }
 settings(){let value=JSON.parse(readFileSync(join(this.root,'config/codegraph.json'),'utf8'));const path=join(this.directory,'settings.json');try{if(existsSync(path))value={...value,...JSON.parse(readFileSync(path,'utf8'))}}catch{return {...value,notice:'运行配置无法读取，已使用项目默认配置'}}return value}
 saveSettings(input){if(this.store.one("SELECT id FROM jobs WHERE job_mode='codegraph' AND status IN ('queued','running')"))bad('代码图谱构建中，请结束后调整参数',409);const current=this.settings();for(const[k,min,max]of [['maxFiles',100,6000],['maxSourceMB',1,60],['timeoutSeconds',30,1800],['maxViewNodes',100,2000],['maxViewEdges',100,6000]]){if(input[k]!==undefined){if(!Number.isInteger(input[k])||input[k]<min||input[k]>max)bad('配置项超出允许范围：'+k);current[k]=input[k]}}delete current.notice;writeFileSync(join(this.directory,'settings.json'),JSON.stringify(current,null,2));return current}
 env(){const bin=join(homedir(),'.local','bin');return {...process.env,PATH:(process.env.PATH||'')+delimiter+bin,PYTHONUNBUFFERED:'1',DO_NOT_TRACK:'1',CODEGRAPH_TELEMETRY:'0'}}
 command(command,args,{cwd=this.root,timeout=30000,signal,log=()=>{}}={}){
  return new Promise((resolvePromise,reject)=>{let output='',buffer='',done=false,timedOut=false;const child=spawn(command,args,{cwd,env:this.env(),stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'}),kill=()=>{try{process.platform==='win32'?child.kill():process.kill(-child.pid,'SIGTERM')}catch{}};
   const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',kill);this.child=null;error?reject(error):resolvePromise(output)};this.child=child;
   const timer=setTimeout(()=>{timedOut=true;kill();setTimeout(()=>{try{process.platform==='win32'?child.kill('SIGKILL'):process.kill(-child.pid,'SIGKILL')}catch{}},1500).unref()},timeout);signal?.addEventListener('abort',kill,{once:true});if(signal?.aborted)kill();
   const take=bytes=>{const text=bytes.toString().replace(/\x1b\[[0-9;?]*[A-Za-z]/g,'');output=(output+text).slice(-16000);buffer=(buffer+text).slice(-32000);const lines=buffer.split(/[\r\n]+/);buffer=lines.pop();for(const line of lines)if(line.trim())log(line.slice(0,1000))};child.stdout.on('data',take);child.stderr.on('data',take);child.on('error',finish);child.on('close',code=>{if(buffer.trim())log(buffer.slice(0,1000));finish(code===0&&!signal?.aborted&&!timedOut?null:Error(signal?.aborted?'代码图谱任务已取消':timedOut?'代码图谱构建超时，原图谱保留':output||'CodeGraph进程退出：'+code))});
  });
 }
 async check(){const output=await this.command(this.python,['-I',join(this.root,'engines/codegraph/run.py'),'--check']);const version=/自检通过：codegraph\s+v?([^\s（(]+)/.exec(output)?.[1]||'';return {ready:version===this.settings().expectedVersion,version,expectedVersion:this.settings().expectedVersion,detail:output.trim(),telemetry:false,workspacePolicy:'managed-copy'}}
 async engine(){try{return {...await this.check(),settings:this.settings()}}catch(e){return {ready:false,version:null,detail:e.message,expectedVersion:this.settings().expectedVersion,settings:this.settings(),telemetry:false,workspacePolicy:'managed-copy'}}}
 material(p,id='primary'){if(!key(id))bad('资料标识无效');const material=this.workbench.materials(p).find(m=>m.id===id);if(!material||material.kind!=='local')bad('请选择本项目已登记的代码资料');let repository;try{repository=realpathSync(material.path);if(!statSync(repository).isDirectory())throw Error()}catch{bad('代码目录不存在；远程项目请先在资料任务中完成获取')}if(repository===sep||repository===homedir())bad('请选择具体代码工程');return {...material,repository}}
 artifacts(p,id='primary'){if(!key(p.id)||!key(id))bad('项目或资料标识无效');return join(this.directory,'graphs',p.id,id)}
 latest(p,id='primary'){return parse(this.store.one('SELECT * FROM code_builds WHERE project_id=? AND material_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1',p.id,id))}
 builds(p){return this.store.all('SELECT * FROM code_builds WHERE project_id=? ORDER BY created_at DESC,rowid DESC LIMIT 60',p.id).map(parse)}
 state(p){return {materials:this.workbench.materials(p).filter(m=>m.kind==='local'),builds:this.builds(p).map(({input_manifest,workspace,repository,...row})=>row),jobs:this.store.jobs().filter(j=>j.project_id===p.id&&j.job_mode==='codegraph'),policy:{workspace:'托管源码副本',sourceMutation:false,telemetry:false,semanticApproval:false}}}
 scan(repository){const config=this.settings(),files=[],skipped=[];let bytes=0;
  const walk=dir=>{for(const e of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){if(e.isSymbolicLink()||SKIP.has(e.name)||(e.name.startsWith('.')&&e.name!=='.gitignore'))continue;const path=join(dir,e.name),rel=relative(repository,path).split(sep).join('/');if(e.isDirectory()){walk(path);continue}if(!e.isFile()||(!SOURCE.test(e.name)&&e.name!=='.gitignore'))continue;const size=statSync(path).size;if(size>2000000){skipped.push({path:rel,reason:'单文件超过2MB'});continue}if(files.length>=config.maxFiles||(bytes+=size)>config.maxSourceMB*1000000)bad('源码超过配置的文件数或容量上限，请缩小代码资料范围');const raw=readFileSync(path);files.push({path:rel,sha256:sha(raw),bytes:raw.length})}};walk(repository);if(!files.some(f=>SOURCE.test(f.path)))bad('此目录没有可索引的代码文件');return {files,skipped,sourceDigest:sha(JSON.stringify(files.map(f=>[f.path,f.sha256])))}}
 mirror(repository,workspace,manifest){
  mkdirSync(workspace,{recursive:true});if(realpathSync(workspace)!==workspace||!workspace.startsWith(realpathSync(this.directory)+sep))bad('托管副本路径不合法');const listFile=join(workspace,'.ontology-files.json');let old=[];try{old=JSON.parse(readFileSync(listFile,'utf8'))}catch{}
  const keep=new Set(manifest.files.map(f=>f.path));for(const rel of old)if(!keep.has(rel)){const path=filePath(workspace,rel);if(existsSync(path)&&!lstatSync(path).isSymbolicLink())rmSync(path)}
  for(const f of manifest.files){const source=filePath(repository,f.path);if(!realpathSync(source).startsWith(repository+sep))bad('源文件不在工程目录');const bytes=readFileSync(source);if(sha(bytes)!==f.sha256)bad('源码在复制时发生变化，请稍后重试');const destination=filePath(workspace,f.path);mkdirSync(dirname(destination),{recursive:true});writeFileSync(destination,bytes)}writeFileSync(listFile,JSON.stringify([...keep]));
 }
 completeWorkspace(workspace){try{if(!workspace?.startsWith(this.directory+sep))return false;const db=new DatabaseSync(join(workspace,'.codegraph','codegraph.db'),{readOnly:true});try{return db.prepare("SELECT value FROM project_metadata WHERE key='index_state'").get()?.value==='complete'}finally{db.close()}}catch{return false}}
 start(p,input={}){
  if(this.closed)bad('服务正在停止');const m=this.material(p,input.materialId||'primary');if(this.store.one("SELECT id FROM jobs WHERE project_id=? AND status IN ('queued','running')",p.id))bad('本项目已有任务，请完成后再构建代码图谱',409);
  const config=this.settings(),job=this.store.createJob(p.id);this.store.run("UPDATE jobs SET job_mode='codegraph',work_options=? WHERE id=?",JSON.stringify({materialId:m.id,rebuild:input.rebuild===true,limits:config}),job.id);
  this.pending=this.pending.then(()=>this.execute(job,p,m,input.rebuild===true)).catch(()=>{});return this.store.job(job.id);
 }
 async execute(job,p,material,rebuild){
  if(this.closed||!this.store.job(job.id)||this.store.job(job.id).status==='cancelled')return;const controller=new AbortController();this.active={id:job.id,controller};this.store.run("UPDATE jobs SET status='running',started_at=?,stage='代码图谱自检' WHERE id=?",new Date().toISOString(),job.id);
  const log=message=>{if(this.store.job(job.id))this.store.event(job.id,'代码图谱',message,this.store.job(job.id).progress)};
  try{const previous=this.latest(p,material.id);if(!this.builder){const check=await this.check();if(!check.ready)bad('CodeGraph版本不匹配，当前'+check.version+'，期望'+check.expectedVersion)}
   this.store.event(job.id,'只读扫描','扫描代码并建立版本指纹；索引只写入平台托管副本',15);const input=this.scan(material.repository);const workspace=!rebuild&&previous&&this.completeWorkspace(previous.workspace)?previous.workspace:join(this.directory,'workspaces',p.id,material.id,uid('workspace'));
   if(!previous||previous.source_digest!==input.sourceDigest||rebuild||workspace!==previous.workspace){this.mirror(material.repository,workspace,input);const runDir=join(this.runtime,'runs',job.id);mkdirSync(runDir,{recursive:true});const inputFile=join(runDir,'codegraph-input.json');writeFileSync(inputFile,JSON.stringify({input:{repositories:[{sourceId:material.id,path:workspace}]},output:{index:{path:join(workspace,'.codegraph')}}}));this.store.event(job.id,'构建代码索引',previous?'同步托管代码图谱':'首次生成托管代码图谱',35);
    if(this.builder)await this.builder({workspace,inputFile,signal:controller.signal,log});else await this.command(this.python,['-I',join(this.root,'engines/codegraph/run.py'),'--input-file',inputFile],{signal:controller.signal,timeout:this.settings().timeoutSeconds*1000,log});
   }else log('代码指纹未变化，复用已完成的索引');if(controller.signal.aborted||this.closed)throw Error('任务已取消');if(this.scan(material.repository).sourceDigest!==input.sourceDigest)bad('分析期间源码已改变，原图谱保留，请重新构建');
   this.store.event(job.id,'导出图谱快照','校验索引并导出完整代码关系及匹配源码',80);const metadata=await exportSnapshot({repository:workspace,projectId:p.id,output:this.artifacts(p,material.id),root:material.repository,prune:false});
   try{metadata.revision=execFileSync('git',['-C',material.repository,'-c','core.hooksPath=/dev/null','rev-parse','HEAD'],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']}).trim()}catch{metadata.revision=''}metadata.materialId=material.id;metadata.workingTree=true;metadata.workspacePolicy='managed-copy';
   if(controller.signal.aborted||this.closed)throw Error('任务已取消，原图谱保留');const id=uid('code_build');this.store.run('INSERT INTO code_builds VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,p.id,material.id,job.id,metadata.snapshotId,workspace,material.repository,input.sourceDigest,JSON.stringify(metadata),JSON.stringify(input),new Date().toISOString());
   this.store.run("UPDATE jobs SET status='completed',stage='代码图谱完成',progress=100,finished_at=? WHERE id=?",new Date().toISOString(),job.id);log(`${metadata.files}个文件、${metadata.nodes}个节点、${metadata.edges}条关系；解析诊断${metadata.parseErrors}份文件，未解析引用${metadata.unresolved}条。静态关系不代表运行时派发。`);
  }catch(e){if(this.store.job(job.id)&&this.store.job(job.id).status!=='cancelled')this.store.run("UPDATE jobs SET status='failed',stage='代码图谱失败，原版本保留',error=?,finished_at=? WHERE id=?",String(e.message).slice(-6000),new Date().toISOString(),job.id)}finally{this.active=null;this.child=null}
 }
 cancel(id){const job=this.store.job(id);if(!job||job.job_mode!=='codegraph'||!['queued','running'].includes(job.status))return false;this.store.run("UPDATE jobs SET status='cancelled',stage='代码图谱已取消，原版本保留',finished_at=? WHERE id=?",new Date().toISOString(),id);if(this.active?.id===id)this.active.controller.abort();return true}
 async close(){this.closed=true;this.active?.controller.abort();await this.pending}
 graph(p,materialId='primary',snapshot){
  if(!key(materialId)||snapshot&&!/^[a-f0-9]{16}$/.test(snapshot))bad('代码图谱版本标识无效');const build=snapshot?parse(this.store.one('SELECT * FROM code_builds WHERE project_id=? AND material_id=? AND graph_snapshot=? ORDER BY created_at DESC,rowid DESC LIMIT 1',p.id,materialId,snapshot)):this.latest(p,materialId);if(!build)bad('当前资料尚未生成这个代码图谱版本',404);
  const cacheKey=p.id+'/'+materialId+'/'+build.graph_snapshot;let graph=this.cache.get(cacheKey);if(!graph){const file=join(this.artifacts(p,materialId),'snapshots',build.graph_snapshot,'graph.json');graph=JSON.parse(readFileSync(file,'utf8'));if(graph.schemaVersion!==1||graph.metadata.project!==p.id||graph.metadata.snapshotId!==build.graph_snapshot)bad('代码快照归属校验失败');this.cache.set(cacheKey,graph);if(this.cache.size>5)this.cache.delete(this.cache.keys().next().value)}return {graph,build,metadata:build.metadata};
 }
 source(p,materialId,snapshot,nodeId){const{graph,build}=this.graph(p,materialId,snapshot),node=graph.nodes.find(n=>n.id===nodeId);if(!node)bad('代码节点不属于此快照',404);const text=graph.sources[node.filePath];if(text===undefined)bad('索引源码未能匹配保存，请重新构建后查看',409);const lines=text.split('\n'),from=Math.max(1,node.startLine-3),to=Math.min(lines.length,Math.max(node.startLine,node.endLine)+5,from+160);let currentMatchesIndex=false,currentAvailable=false;
  try{const path=filePath(build.repository,node.filePath);if(realpathSync(path).startsWith(realpathSync(build.repository)+sep)&&statSync(path).size<=2000000){currentAvailable=true;currentMatchesIndex=sha(readFileSync(path))===sha(Buffer.from(text))}}catch{}
  return {path:node.filePath,nodeId,codeSnapshot:build.graph_snapshot,from,to,total:lines.length,code:lines.slice(from-1,to).join('\n'),sha256:sha(Buffer.from(text)),snapshotSource:true,currentAvailable,currentMatchesIndex,notice:'展示冻结索引所匹配的源码；当前工作区是否相同另行核验'};
 }
 candidates(p,{materialId='primary',codeSnapshot,ontologySnapshot,modelId}={}){
  const {graph}=this.graph(p,materialId,codeSnapshot),data=this.workbench.data(p,ontologySnapshot);
  if(modelId&&!data.nodes.some(n=>n.id===modelId&&n.model!=='CTX'))bad('本体定义不属于此快照',404);
  return matchSymbols(data,graph,materialId,modelId);
 }
 linkRows(p,input={}){const materialId=input.materialId||'primary',latest=this.latest(p,materialId);return this.store.all('SELECT * FROM code_links WHERE project_id=? AND material_id=? ORDER BY created_at DESC',p.id,materialId).map(r=>({...r,stale:r.ontology_snapshot!==p.active_snapshot||r.code_snapshot!==latest?.graph_snapshot}))}
 decideLink(p,input){if(!['confirmed','rejected'].includes(input.status)||!String(input.reason||'').trim())bad('请选择映射处理方式并填写依据');if(input.ontologySnapshot!==p.active_snapshot||input.codeSnapshot!==this.latest(p,input.materialId||'primary')?.graph_snapshot)bad('本体或代码版本已变化，请刷新重新核验',409);const candidate=this.candidates(p,input).find(r=>r.modelId===input.modelId&&r.nodeId===input.nodeId);if(!candidate)bad('映射缺少版本一致的源码证据，不能确认');const id=uid('code_link');this.store.run('INSERT INTO code_links VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,ontology_snapshot,material_id,code_snapshot,model_id,node_id) DO UPDATE SET status=excluded.status,reason=excluded.reason,created_at=excluded.created_at',id,p.id,candidate.ontologySnapshot,candidate.materialId,candidate.codeSnapshot,candidate.modelId,candidate.nodeId,candidate.path,candidate.sourceHash,input.status,String(input.reason).slice(0,3000),new Date().toISOString());return {ok:true,notice:'代码映射处理已保存；不改变本体业务评审状态'}}
 context(p,input){
  if(!input.codeSnapshot)bad('请固定代码图谱版本');const{graph,metadata}=this.graph(p,input.materialId||'primary',input.codeSnapshot);const ids=Array.isArray(input.nodeIds)?input.nodeIds:[input.nodeId];if(!ids.length||ids.length>20||ids.some(id=>!graph.nodes.some(n=>n.id===id)))bad('请选择此代码快照内1至20个节点');const hops=input.hops===2?2:1,direction=['in','out'].includes(input.direction)?input.direction:'both',selected=new Set(ids);let frontier=new Set(ids);
  for(let i=0;i<hops;i++){const next=new Set();for(const e of graph.edges){if(direction!=='in'&&frontier.has(e.source))next.add(e.target);if(direction!=='out'&&frontier.has(e.target))next.add(e.source)}for(const id of next)selected.add(id);frontier=next}
  const total=selected.size,limit=Math.min(100,Math.max(1,Number(input.limit)||60)),visible=new Set([...selected].slice(0,limit)),nodes=graph.nodes.filter(n=>visible.has(n.id)),edges=graph.edges.filter(e=>visible.has(e.source)&&visible.has(e.target)),snippets=[];let remaining=24000;
  for(const node of nodes){if(input.includeSnippets===false||remaining<=0||snippets.length>=12)break;if(!['method','function','route','class'].includes(node.kind))continue;const text=graph.sources[node.filePath];if(text===undefined)continue;const code=text.split('\n').slice(Math.max(0,node.startLine-1),Math.min(node.endLine,node.startLine+60)).join('\n').slice(0,remaining);remaining-=code.length;snippets.push({nodeId:node.id,path:node.filePath,from:node.startLine,sha256:sha(Buffer.from(text)),code})}
  return {metadata,nodes,edges:edges.slice(0,300),snippets,total,truncated:total>nodes.length||edges.length>300,hops,direction,sourceBudgetChars:24000,notice:'静态代码关系及候选影响范围；不证明运行时派发、跨服务效果或测试通过'};
 }
 mappings(p,data,materialId,codeSnapshot){
  const {graph}=this.graph(p,materialId,codeSnapshot);
  const saved=new Map(this.linkRows(p,{materialId}).filter(s=>s.ontology_snapshot===data.snapshot.id&&s.code_snapshot===codeSnapshot)
    .map(s=>[s.model_id+'|'+s.node_id,s.status]));
  return matchSymbols(data,graph,materialId).map(m=>({...m,status:saved.get(m.modelId+'|'+m.nodeId)||'candidate'}))
    .filter(m=>m.status!=='rejected'&&(m.confidence==='exact'||m.status==='confirmed'))
    .sort((a,b)=>Number(b.status==='confirmed')-Number(a.status==='confirmed'));
 }
 joint(p,data,input,available){
  const {materialId='primary',codeSnapshot,ids}=input;
  const mappings=(available??this.mappings(p,data,materialId,codeSnapshot)).filter(m=>ids.includes(m.modelId));
  const checks=new Map();
  for(const m of mappings){
    if(!checks.has(m.path))checks.set(m.path,this.source(p,materialId,codeSnapshot,m.nodeId).currentMatchesIndex);
    m.currentMatchesIndex=checks.get(m.path);
  }
  const nodeIds=[...new Set(mappings.map(m=>m.nodeId))].slice(0,20);
  return {materialId,codeSnapshot,mappings,code:nodeIds.length?this.context(p,{...input,materialId,nodeIds}):null};
 }
 async handle(p,action,method,input){
  const materialId=input.materialId||'primary';
  if(action===''&&method==='GET')return this.state(p);
  if(action==='build'&&method==='POST')return this.start(p,input);
  if(action==='view'&&method==='GET'){const{graph,metadata}=this.graph(p,materialId,input.codeSnapshot);const settings=this.settings(),asked={grouping:input.grouping==='details'?'details':'auto',level:['dir','file','symbol'].includes(input.level)?input.level:undefined,scope:input.scope||'',tests:input.tests==='true',kinds:input.kinds?String(input.kinds).split(',').slice(0,12):[],relation:input.relation||'',focus:input.focus||'',hops:Number(input.hops)===2?2:1};let selectedGraph=graph;if(asked.focus&&['in','out'].includes(input.direction)){const ids=new Set([asked.focus]);let frontier=new Set(ids);for(let i=0;i<asked.hops;i++){const next=new Set();for(const e of graph.edges){if(input.direction==='out'&&frontier.has(e.source))next.add(e.target);if(input.direction==='in'&&frontier.has(e.target))next.add(e.source)}for(const id of next)ids.add(id);frontier=next}selectedGraph={...graph,nodes:graph.nodes.filter(n=>ids.has(n.id)),edges:graph.edges.filter(e=>ids.has(e.source)&&ids.has(e.target))}}return {metadata,...partitionedPage(selectedGraph,asked,{...LIMITS,nodes:settings.maxViewNodes,links:settings.maxViewEdges}),notice:'仅绘制当前范围；搜索覆盖整个代码快照，静态调用不等于运行记录'}}
  if(action==='search'&&method==='GET'){const{graph,metadata}=this.graph(p,materialId,input.codeSnapshot);return {metadata,results:searchGraph(graph,String(input.query||'').slice(0,200),input.tests==='true',Math.min(100,Math.max(1,Number(input.limit)||30)))}}
  if(action==='node'&&method==='GET'){const{graph,metadata}=this.graph(p,materialId,input.codeSnapshot);const detail=nodeDetail(graph,input.id,80);if(!detail)bad('代码节点不属于此快照',404);
   if(input.ontologySnapshot||input.baseline){
    if(!input.codeSnapshot)bad('反查业务定义需固定代码快照');
    const data=input.baseline?this.workbench.published(p,input.baseline):this.workbench.data(p,input.ontologySnapshot);
    if(input.ontologySnapshot&&input.ontologySnapshot!==data.snapshot.id)bad('基线与请求快照不匹配');
    const links=this.mappings(p,data,materialId,input.codeSnapshot).filter(m=>m.nodeId===input.id);
    const currentMatchesIndex=this.source(p,materialId,input.codeSnapshot,input.id).currentMatchesIndex;
    return {metadata,...detail,ontologySnapshot:data.snapshot.id,baseline:input.baseline||null,currentMatchesIndex,
      mappings:links.slice(0,40),totalMappings:links.length,mappingsTruncated:links.length>40};
   }
   return {metadata,...detail}}
  if(action==='source'&&method==='GET')return this.source(p,materialId,input.codeSnapshot,input.id);
  if(action==='links'&&method==='GET'){const codeSnapshot=input.codeSnapshot||this.latest(p,materialId)?.graph_snapshot;return {candidates:this.candidates(p,{...input,materialId,codeSnapshot}).filter(x=>!input.nodeId||input.nodeId===x.nodeId),decisions:this.linkRows(p,{materialId})}}
  if(action==='links'&&method==='POST')return this.decideLink(p,input);
  if(action==='context'&&method==='POST')return this.context(p,input);
  if(['combined-context','packet'].includes(action)&&method==='POST'){
   if(!input.codeSnapshot)bad('请固定代码图谱版本');
   if(!Array.isArray(input.ids)||!input.ids.length)bad('请选择本体元素');
   if(!input.ontologySnapshot&&!input.baseline)bad('请固定本体快照或已发布基线');
   const data=input.baseline?this.workbench.published(p,input.baseline):this.workbench.data(p,input.ontologySnapshot);
   if(input.ontologySnapshot&&input.ontologySnapshot!==data.snapshot.id)bad('基线与请求快照不匹配');
   const joint=this.joint(p,data,input);
   if(action==='packet'||input.format||input.budgetTokens!==undefined)return knowledgePacket(data,input,joint);
   return {ontology:codingContext(data,input),code:joint.code,mappings:joint.mappings,notice:'本体与代码版本独立；候选映射不代表业务批准'};
  }
  if(action==='compare'&&method==='GET'){if(!input.from||!input.to)bad('请选择两个代码快照');const a=this.graph(p,materialId,input.from),b=this.graph(p,materialId,input.to),old=new Map(a.build.input_manifest.files.map(f=>[f.path,f.sha256])),next=new Map(b.build.input_manifest.files.map(f=>[f.path,f.sha256])),files={added:[...next.keys()].filter(k=>!old.has(k)),removed:[...old.keys()].filter(k=>!next.has(k)),changed:[...next.keys()].filter(k=>old.has(k)&&old.get(k)!==next.get(k))};return {from:a.metadata,to:b.metadata,files,notice:'按完整输入文件哈希比较；代码结构变化不等同于业务语义变化'}}
  if(action==='export'&&method==='GET'){const{graph,metadata}=this.graph(p,materialId,input.codeSnapshot);return {schemaVersion:graph.schemaVersion,metadata,nodes:graph.nodes,edges:graph.edges,sourceIncluded:false}}
  bad('代码图谱接口不存在',404);
 }
}
