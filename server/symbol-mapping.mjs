import {createHash} from 'node:crypto';

const indexCache=new WeakMap();
function index(graph){
  if(indexCache.has(graph))return indexCache.get(graph);
  const files=new Map();
  for(const node of graph.nodes){
    if(!files.has(node.filePath))files.set(node.filePath,{nodes:[]});
    files.get(node.filePath).nodes.push(node);
  }
  indexCache.set(graph,files);
  return files;
}

function declarations(model,nodes,line){
  const type=['M1','MM'].includes(model.model)||!!model.declaredClass;
  const symbol=model.methodName || model.implementationFacts?.[0]?.symbol?.split('.').at(-1);
  const route=model.endpoint;
  const types=nodes.filter(n=>['class','interface','enum','record'].includes(n.kind)&&(!model.declaredClass||n.name===model.declaredClass));
  const inside=n=>n.startLine<=line && n.endLine>=line;
  const functions=nodes.filter(n=>['method','function'].includes(n.kind) &&
    (!symbol || n.name===symbol));
  const routes=nodes.filter(n=>n.kind==='route'&&inside(n)&&
    (!route || n.name===route.method+' '+route.path));
  const ordered=list=>list.filter(inside).sort((a,b)=>(a.endLine-a.startLine)-(b.endLine-b.startLine));
  const methods=ordered(functions);
  const exact=type?ordered(types).slice(0,1):[...methods.slice(0,1),...routes];
  if(exact.length)return exact.map(node=>({node,confidence:'exact',basis:'文件哈希一致，证据行位于声明范围内'}));
  // Never widen an anchored method to its next sibling. A fallback is for review only.
  if(!type && (symbol || route)){
    const near=functions.filter(n=>n.startLine>line&&n.startLine<=line+6 && symbol===n.name);
    return near.length===1?[{node:near[0],confidence:'nearby',basis:'仅同名邻近声明，需人工确认'}]:[];
  }
  return ordered(types).slice(0,1).map(node=>({node,confidence:'container',basis:'仅命中所属类型，未定位具体方法'}));
}

export function matchSymbols(data,graph,materialId='primary',modelId){
  const rows=new Map(),files=index(graph),prefix=materialId+'/';
  for(const model of data.nodes){
    if(model.model==='CTX'||modelId&&model.id!==modelId)continue;
    if(model.materialId && model.materialId!==materialId)continue;
    const anchors=(model.evidence||[]).map(e=>({e,target:model}));
    // The application entry has its own evidence. Do not bind every downstream helper to the endpoint.
    const entry=model.model==='M2'?model.implementation?.[0]:undefined;
    if(entry?.method)for(const e of entry.evidence||[])anchors.push({e,target:{methodName:entry.method}});
    for(const {e,target} of anchors){
      if(typeof e.path!=='string'||!Number.isInteger(e.line)||e.line<1)continue;
      let path=e.path;
      if(path.startsWith(prefix)&&!(materialId==='primary'&&files.has(path)))path=path.slice(prefix.length);
      else if(materialId!=='primary')continue;
      const file=files.get(path);
      if(!file || typeof graph.sources[path]!=='string')continue;
      file.hash??=createHash('sha256').update(graph.sources[path]).digest('hex');
      if(file.hash!==e.sha256)continue;
      for(const {node,confidence,basis} of declarations(target,file.nodes,e.line)){
        const key=model.id+'|'+node.id;
        if(rows.get(key)?.confidence==='exact')continue;
        rows.set(key,{modelId:model.id,model:model.model,label:model.label,nodeId:node.id,
          symbol:node.qualifiedName||node.name,signature:node.signature||undefined,
          path,sourceHash:e.sha256,line:e.line,from:node.startLine,to:node.endLine,
          codeSnapshot:graph.metadata.snapshotId,ontologySnapshot:data.snapshot.id,
          materialId,status:'candidate',confidence,basis:basis+'；仍需核验业务含义'});
      }
    }
  }
  return [...rows.values()];
}
