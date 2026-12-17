import {icon,esc,number,time} from './ui.js';
const pages=[
 ['overview','home','项目首页',['overview','workbench','jobs','compare','exports','summary']],
 ['codegraph','graph','代码图谱',[]],
 ['graph','layers','业务图谱',['graph','models','flows','queries','semantic']],
 ['confirm','check','知识确认',['confirm','ai','review','quality']],
 ['coding','spark','AI 编程',['coding','agents','history']]
];
export function studioNav(route,titles){
 const active=pages.find(([id,,,children])=>id===route||children.includes(route));
 const link=([id,ic,name])=>`<a href="#/${id}" class="nav-link ${id===active?.[0]?'active':''}">${icon(ic,17)}<span>${name}</span></a>`;
 document.getElementById('navigation').innerHTML=pages.map(link).join('');
 document.getElementById('studio-settings').classList.toggle('active',route==='settings');
 return active?.[3].length?`<nav class="studio-tabs">${active[3].map(id=>`<a href="#/${id}" class="${route===id?'current':''}">${titles[id]}</a>`).join('')}</nav>`:'';
}
function net(color){
 const hubs=[[60,66],[28,30],[98,19],[112,83],[46,108]];
 let edges='',dots='';
 for(let i=0;i<65;i++){
   const [x,y]=hubs[i%5],d=i<5?0:8+i*.39,a=x+Math.cos(i*2.4)*d,b=y+Math.sin(i*2.4)*d;
   edges+=`<path d="M${i<5?60:x} ${i<5?66:y}L${a} ${b}" stroke="${color}" opacity=".35"/>`;
   dots+=`<circle cx="${a}" cy="${b}" r="${i<5?6:1.7+i%3*.48}" fill="${i%4?color:'#38b49e'}"/>`;
 }
 return `<svg aria-hidden="true" viewBox="0 0 150 140">${edges+dots}</svg>`;
}
export async function home(el,{project:p,data,api,submit,build}){
 const state=await api('/v1/projects/'+p.id+'/status');
 if(!el.isConnected)return;
 const versions=state.versions,b=versions[0],busy=state.jobs.some(j=>['running','queued'].includes(j.status));
 const stat=(route,name,value,unit,note,color)=>`<a class="panel studio-stat" href="#/${route}">${net(color)}<h2>${name} ↗</h2><div><strong>${value}</strong> ${unit}</div><small>${note}</small></a>`;
 el.innerHTML=`<div class="studio-row"><div><h1 translate="no">${esc(p.name)}</h1><small translate="no">${esc(data.snapshot.id)} · ${time(data.snapshot.created_at)}</small></div>
 <div class="studio-row"><button class="button" data-new>接入建模资料</button><button class="button" id="studio-build" ${busy?'disabled':''}>${p.source_type==='documents'?'重新分析':'更新双图谱'}</button></div></div>
 <div class="studio-row studio-status"><span>✓ 接入资料</span><span>✓ 业务建模</span><span>${b?'✓ 代码解析':'代码图谱待构建'}</span><span>${busy?'构建中':state.status==='needs_selection'?'需选择代码版本':b?'草稿可用':'仅业务本体'}</span><a href="#/confirm">核验知识 →</a></div>
 <div class="studio-pair">${stat('codegraph','代码图谱',b?number(b.nodes):'—','个节点',b?number(b.edges)+' 条关系 · '+esc(b.codeSnapshot.slice(0,10)):'构建代码图谱','#458ada')}
 ${stat('graph','业务图谱',number(data.counts?.rules??data.nodes.filter(n=>n.model==='M3').length),'条规则',number(data.counts?.objects||0)+' 个业务对象','#9562e4')}</div>
 <form class="panel studio-prompt"><h2>✦ 用项目知识辅助编程</h2>
 <textarea class="field-input" required maxlength="4000" aria-label="研发需求" placeholder="描述研发需求，自动匹配业务规则与代码位置"></textarea>
 <div class="studio-row"><select class="field-input" aria-label="研发阶段"><option value="development">开发</option><option value="analysis">需求分析</option><option value="design">架构设计</option><option value="testing">测试</option><option value="review">评审</option></select><a href="#/agents">接入 OpenCode</a><button class="button primary">生成研发上下文 →</button></div></form>
 <section class="panel panel-body"><div class="studio-row"><h2>最近任务</h2><a href="#/jobs">任务中心 →</a></div>
 ${state.jobs.slice(0,3).map(j=>`<div class="studio-row studio-job"><span>${esc(j.stage)}</span><span>${esc(j.status)} · ${Number(j.progress)}%</span></div>`).join('')}</section>`;
 el.querySelector('#studio-build').onclick=build;
 el.querySelector('form').onsubmit=e=>{e.preventDefault();submit(el.querySelector('textarea').value,el.querySelector('select').value)};
}
