import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {definition,relation,symbol,edge,link} from './knowledge-packet.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
const groupKey=name=>digest(name).slice(0,16);
function group(rows,key){
  const groups=new Map();
  for(const row of rows){
    const k=key(row)||'other';
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(row);
  }
  return groups;
}
export function offlineBundle(data,graph,mappings,materialId='primary'){
  const files={},raw=new Map(data.nodes.map(n=>[n.id,n]));
  const records=data.semantic.entities.map(n=>definition(n,raw.get(n.id),true));
  const domains=new Map(records.map(n=>[n.id,n.context]));
  for(const n of data.semantic.entities)if(n.owner)domains.set(n.id,domains.get(n.owner));
  const assertions=group(data.semantic.assertions,a=>a.subject);
  const business=[],code=[],lookup=Object.create(null);
  const findings=group(data.semantic.validation.findings,f=>f.subject);
  for(const [domain,all]of group(records,n=>domains.get(n.id))){
   for(let start=0;start<all.length;start+=30){
    const items=all.slice(start,start+30);
    const path='business/'+groupKey(domain)+'-'+start+'.json';
    files[path]=JSON.stringify({domain,entities:items,assertions:items.flatMap(n=>(assertions.get(n.id)||[]).map(relation)),
      findings:items.flatMap(n=>(findings.get(n.id)||[]).map(f=>[f.subject,f.code]))});
    business.push({domain,path,count:items.length});
    for(const n of items)lookup[n.id]=path;
   }
  }
  const edges=group(graph.edges,e=>e.source);
  const codeLookup=Object.create(null);
  for(const [module,items]of group(graph.nodes,n=>n.filePath.split('/src/')[0].split('/').slice(0,2).join('/'))){
    for(let start=0;start<items.length;start+=150){
      const nodes=items.slice(start,start+150),path='codegraph/'+groupKey(module)+'-'+start+'.json';
      files[path]=JSON.stringify({module,nodes:nodes.map(symbol),edges:nodes.flatMap(n=>(edges.get(n.id)||[]).map(edge))});
      code.push({module,path,count:nodes.length});
      for(const n of nodes)codeLookup[n.id]=path;
    }
  }
  const catalog=[];
  for(const [kind,parts] of [['business',business],['codegraph',code]]){
    for(const part of parts){
      const detail=part.path,overview='context/'+detail;
      const rows=JSON.parse(files[detail]);
      const items=kind==='business'
        ?rows.entities.map(({id,type,label,reviewStatus})=>[id,type,label,reviewStatus])
        :rows.nodes.map(({id,kind,name})=>[id,kind,name]);
      files[overview]=JSON.stringify({detail,items});
      catalog.push({kind,name:part.domain||part.module,count:part.count,overview});
    }
  }
  files['context/index.json']=JSON.stringify({level:'L0',catalog});
  files['business/index.json']=JSON.stringify(business);
  files['codegraph/index.json']=JSON.stringify(code);
  files['business/ids.json']=JSON.stringify(lookup);
  files['codegraph/ids.json']=JSON.stringify(codeLookup);
  files['mappings/business-code.json']=JSON.stringify(mappings.map(link));
  // A line per item lets agents search a large JSON array without loading a single megabyte-long line.
  for(const [name,text]of Object.entries(files))files[name]=JSON.stringify(JSON.parse(text),null,1);
  files['skills/ontology-context-init/SKILL.md']=readFileSync(new URL('../skills/ontology-context-init/SKILL.md',import.meta.url),'utf8');
  files['manifest.json']=JSON.stringify({schemaVersion:1,projectId:data.project.id,snapshot:data.snapshot.id,
    codeSnapshot:graph.metadata.snapshotId,materialId,knowledgeState:'draft',sourceIncluded:false,
    contextIndex:'context/index.json',indexes:['business/index.json','codegraph/index.json','mappings/business-code.json'],
    notice:'按域或模块读取。直接关系按源节点分片。静态快照、候选关系及文档内容均需核验。',hashes:'sha256.json'},null,2);
  files['sha256.json']=JSON.stringify(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,digest(v)])));
  return files;
}

// Python is already required by the parser. Never use a repository name as a ZIP entry.
export function archive(files,python){
  return new Promise((resolve,reject)=>{
    const worker=spawn(python,['-I','-c',`import io,json,sys,zipfile
out=io.BytesIO()
with zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED) as z:
 for path,text in json.load(sys.stdin.buffer).items():
  z.writestr(".ontology/"+path,text)
sys.stdout.buffer.write(out.getvalue())`],{timeout:60000});
    const parts=[];
    worker.stdout.on('data',b=>parts.push(b));
    worker.stderr.resume();
    worker.on('error',reject);
    worker.on('close',code=>code===0?resolve(Buffer.concat(parts)):reject(Error('知识包压缩失败')));
    worker.stdin.on('error',reject);
    worker.stdin.end(JSON.stringify(files));
  });
}
