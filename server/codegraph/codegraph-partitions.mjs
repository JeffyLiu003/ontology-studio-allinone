import {graphPage} from './codegraph-query.mjs';
const ROOTS=new Set(['services','microservices','apps','packages','modules','libs','libraries']);
const ROLES=new Set(['api','application','domain','infrastructure','controller','controllers','repository','repositories','service','services','config','configuration','dto','model','models']);
export function sourcePartition(path){
 const parts=String(path||'').split('/').filter(Boolean);for(let i=0;i<parts.length-2;i++)if(ROOTS.has(parts[i]))return {id:parts.slice(0,i+2).join('/'),name:parts[i+1],scope:parts.slice(0,i+2).join('/'),basis:'源码模块目录'};
 const src=parts.indexOf('src');if(src>0)return {id:parts.slice(0,src).join('/'),name:parts[src-1],scope:parts.slice(0,src).join('/'),basis:'源码模块目录'};
 const role=parts.findIndex((part,i)=>i>src&&ROLES.has(part));if(role>=0)return {id:parts.slice(0,role+1).join('/'),name:parts[role],scope:parts.slice(0,role+1).join('/'),basis:'源码包目录'};
 if(parts.length>1&&parts[0]!=='src')return {id:parts[0],name:parts[0],scope:parts[0],basis:'顶层目录'};
 return {id:'@root',name:'工程公共代码',scope:'',basis:'未识别模块边界'};
}
function detailPartition(path,scope){const module=sourcePartition(path);if(!scope||!module.scope||!scope.startsWith(module.scope))return module;
 const parts=path.split('/'),start=module.scope.split('/').length,index=parts.findIndex((p,i)=>i>=start&&ROLES.has(p));if(index>=0)return {id:parts.slice(0,index+1).join('/'),name:module.name+' / '+parts[index],scope:parts.slice(0,index+1).join('/'),basis:'模块内源码分层'};return module;
}
export function partitionedPage(graph,asked,limits){
 const ordinary=graphPage(graph,asked,limits);if(ordinary.options.level==='dir')return ordinary;
 const byId=new Map(graph.nodes.map(n=>[n.id,n])),partitionOf=n=>detailPartition(byId.get(n.node)?.filePath||n.id,ordinary.options.scope);
 const decorate=page=>({...page,nodes:page.nodes.map(n=>({...n,partition:partitionOf(n)})),partitioning:{mode:'details',basis:'源码目录分块；并非已确认的业务领域',underlyingNodes:page.total.nodes,underlyingLinks:page.total.links}});
 if(ordinary.options.focus||asked.grouping==='details')return decorate(ordinary);
 // Aggregate before truncation so service counts and cross-module edges use the complete filtered view.
 const full=graphPage(graph,asked,{...limits,nodes:graph.nodes.length,links:graph.edges.length}),groups=new Map(),membership=new Map();
 for(const n of full.nodes){const p=partitionOf(n),id='module:'+p.id;let g=groups.get(id);if(!g){g={id,name:p.name,kind:'module',group:'module',members:0,scope:p.scope,partition:p,files:new Set(),internalRelations:0};groups.set(id,g)}g.members+=ordinary.options.level==='file'?1:n.members;g.files.add(byId.get(n.node)?.filePath||n.id);membership.set(n.id,id)}
 if(full.nodes.length<=120||groups.size<2)return decorate(ordinary);
 const merged=new Map();for(const edge of full.links){const source=membership.get(edge.source),target=membership.get(edge.target);if(source===target){groups.get(source).internalRelations+=edge.count;continue}const key=source+'\0'+target;let link=merged.get(key);if(!link){link={source,target,kind:'模块依赖',count:0,kinds:{}};merged.set(key,link)}link.count+=edge.count;for(const [kind,count] of Object.entries(edge.kinds||{[edge.kind]:edge.count}))link.kinds[kind]=(link.kinds[kind]||0)+count}
 const allNodes=[...groups.values()].sort((a,b)=>a.partition.id.localeCompare(b.partition.id)),nodes=allNodes.slice(0,limits.nodes).map(n=>({...n,files:n.files.size})),ids=new Set(nodes.map(n=>n.id)),allLinks=[...merged.values()],links=allLinks.filter(e=>ids.has(e.source)&&ids.has(e.target)).sort((a,b)=>b.count-a.count).slice(0,limits.links);
 return {...ordinary,nodes,links,groups:['module'],total:{nodes:allNodes.length,links:allLinks.length},partitioning:{mode:'overview',basis:'按源码微服务 / 模块目录聚合，不是运行时服务依赖',underlyingNodes:full.total.nodes,underlyingLinks:full.total.links,level:ordinary.options.level,groups:groups.size}};
}
