import {esc} from './ui.js';

const fields=`<label><span>研发阶段</span><select id="cx-stage" class="field-input">
<option value="analysis">需求分析</option><option value="design">架构设计</option><option value="development">开发</option><option value="testing">测试</option><option value="review">评审</option></select></label>
<label><span>估算 Token 预算</span><input class="field-input" type="number" min="1000" max="16000" value="3000" id="cx-budget"></label>`;
const submit=(api,path,value,method='POST')=>api(path,{method,body:JSON.stringify(value)});
const num=n=>n==null?'—':n;
const pct=x=>Math.round(x*100)+'%';
const metric=(label,value)=>`<div><small>${label}</small><strong>${esc(value)}</strong></div>`;
const duration=n=>n==null?'—':n+' ms';
const warning=(el,e)=>{el.textContent=e.message;el.classList.add('cx-error')};
const getFields=get=>({stage:get('stage').value,budgetTokens:Number(get('budget').value)});
const setFields=(get,d)=>{get('stage').value=d.stage;get('budget').value=d.budgetTokens};

export async function mountContextSettings(host,api){
  const get=k=>host.querySelector('#cx-'+k);
  host.innerHTML=`<div class="panel-head"><h2>上下文策略</h2></div><div class="panel-body cx">
    <p>全局默认值应用于上下文中心和新工具。仅在本地检索，不调用大模型。</p>
    <form class="cx-row">${fields}
    <label><span>候选上限</span><input id="cx-top" type="number" min="1" max="20" class="field-input"></label>
    <label><span>默认资料</span><select id="cx-code" class="field-input"><option value="auto">自动关联代码</option><option value="off">仅业务本体</option></select></label>
    <button class="button primary" disabled>保存策略</button><span role="status"></span></form>
    <p>预算范围 1000–16000，按紧凑 JSON 的 UTF-8 字节数估算。多版本时须选定代码快照。</p></div>`;
  const status=host.querySelector('[role=status]'),save=host.querySelector('button');
  try{
    const cfg=await api('/context/settings');
    setFields(get,cfg);get('top').value=cfg.topK;get('code').value=cfg.useCode?'auto':'off';
    save.disabled=false;
    host.querySelector('form').onsubmit=async e=>{
      e.preventDefault();save.disabled=true;status.className='';
      try{
        await submit(api,'/context/settings',{...getFields(get),topK:Number(get('top').value),useCode:get('code').value==='auto'},'PUT');
        status.textContent='上下文策略已保存';
      }catch(err){warning(status,err)}finally{save.disabled=false}
    };
  }catch(err){warning(status,err)}
}

function download(packet){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(packet)],{type:'application/json'}));
  a.download='context-'+packet.manifest.snapshot+'-'+packet.manifest.level+'.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

export async function mountContextCenter(host,data,api,draft={pins:[]}){
  const base='/projects/'+data.project.id, snapshot=data.snapshot.id;
  const root=document.createElement('div');
  root.className='cx';
  const get=k=>root.querySelector('#cx-'+k);
  const requirement=host.querySelector('#coding-requirement');
  const legacy=document.createElement('details');
  legacy.className='panel cx-legacy';
  legacy.innerHTML='<summary>手工选择、传统知识包与接入脚本</summary>';
  for(const panel of host.querySelectorAll(':scope > section'))legacy.append(panel);
  host.append(root,legacy);
  root.innerHTML=`<section class="panel panel-body">
    <div class="cx-line"><b>研发需求</b><span class="cx-chip" translate="no">${esc(snapshot)}</span></div>
    <div id="cx-prompt"></div>
    <div class="cx-row">${fields}
      <label><span>知识层级</span><select class="field-input" id="cx-level"><option value="L0">L0 · 候选目录</option><option value="L1" selected>L1 · 任务包</option><option value="L2">L2 · 详细定义</option></select></label>
      <label class="cx-grow"><span>代码快照</span><select id="cx-version" class="field-input"><option value="">仅业务本体</option></select></label>
      <button class="button primary" id="cx-run" disabled>生成上下文</button>
    </div>
    <div class="cx-line cx-note"><span>本地检索 · 默认不含源码 · Token 为估算值</span><a href="#/settings">上下文策略</a></div>
    <div id="cx-status" role="status"></div>
  </section>
  <div id="cx-output" aria-live="polite"></div>
  <details class="panel" id="cx-eval"><summary>检索评测与调用记录</summary>
    <div class="panel-body"><p>选出期望命中的定义，使用当前需求重新检索。评测目标不参与排序。</p>
    <div class="cx-row"><input id="cx-filter" class="field-input cx-grow" placeholder="搜索期望定义或 ID">
    <button id="cx-score" class="button">运行评测</button><button id="cx-refresh" class="button">刷新记录</button></div>
    <div id="cx-targets"></div><div id="cx-picked"></div><div id="cx-history"></div></div></details>`;
  const oldLabel=requirement.parentElement;
  get('prompt').append(requirement);
  if(draft.q)requirement.value=draft.q;
  requirement.oninput=()=>draft.q=requirement.value;
  const pins=document.createElement('div');
  pins.className='cx-row';
  get('prompt').append(pins);
  function drawPins(){
    pins.replaceChildren();
    for(const item of draft.pins){
      const b=document.createElement('button');
      b.className='button small';b.textContent=item.label+' ×';b.translate=false;
      b.onclick=()=>{
        draft.pins=draft.pins.filter(x=>x!==item);
        draft.version=draft.pins.find(x=>x.version)?.version;
        clear();drawPins();
      };
      pins.append(b);
    }
  }
  drawPins();
  oldLabel.remove();
  requirement.setAttribute('aria-label','研发需求');
  const output=get('output'),status=get('status'),expected=new Set();
  const versions=[];
  let serial=0;
  function clear(){
    serial++;output.replaceChildren();status.textContent='';status.className='';
  }
  function targets(){
    const q=get('filter').value.toLowerCase();
    get('targets').innerHTML=data.semantic.entities.filter(n=>(n.label+' '+n.id).toLowerCase().includes(q)).slice(0,60)
      .map(n=>`<label translate="no"><input type="checkbox" value="${esc(n.id)}" ${expected.has(n.id)?'checked':''}> ${esc(n.type)} · ${esc(n.label)} <small>${esc(n.id)}</small></label>`).join('');
    get('picked').innerHTML=[...expected].map(id=>`<button translate="no" class="cx-chip" data-id="${esc(id)}">${esc(id)} ×</button>`).join('');
  }
  get('targets').onchange=e=>{if(e.target.checked)expected.add(e.target.value);else expected.delete(e.target.value);targets()};
  get('picked').onclick=e=>{expected.delete(e.target.dataset.id);targets()};
  get('filter').oninput=targets;
  async function history(){
    try{
      const h=await api(base+'/context/history');
      get('history').innerHTML=`<p>最近一百次调用 · 本地耗时</p><b>P50 ${duration(h.p50)}　P95 ${duration(h.p95)}</b>
        <div class="cx-scroll"><table><thead><tr><th>时间</th><th>调用</th><th>耗时</th><th>估算 Token</th><th>状态</th><th>追踪编号</th></tr></thead><tbody>${h.rows.map(r=>`<tr translate="no"><td>${new Date(r.time).toLocaleString()}</td><td>${esc(r.action)} · ${esc(r.level)}</td><td>${duration(r.ms)}</td><td>${num(r.estimatedTokens)}</td><td>${esc(r.status)} ${r.evaluation?'Recall@5 '+pct(r.evaluation.recall5):''}</td><td>${esc(r.id)}</td></tr>`).join('')}</tbody></table></div>`;
    }catch(e){warning(get('history'),e)}
  }
  get('eval').ontoggle=()=>{if(get('eval').open){targets();history()}};
  get('refresh').onclick=history;
  async function run(action,extra={}){
    const req=++serial;
    status.className='';
    if(action==='resolve'||action==='evaluate')output.replaceChildren();
    const q=[requirement.value.trim(),...draft.pins.map(x=>x.label)].filter(Boolean).join(' ');
    if(!q){requirement.focus();status.textContent='请先输入研发需求。';return}
    const v=versions[Number(get('version').value)-1];
    if(get('version').value==='choose'){status.textContent='请明确选择代码版本或仅业务本体。';return}
    if(draft.version&&(!v||v.codeSnapshot!==draft.version.codeSnapshot||v.materialId!==draft.version.materialId)){
      status.textContent='所选节点与代码版本不一致';return;
    }
    const pinnedIds=[...new Set(draft.pins.map(x=>x.id).filter(Boolean))];
    const input={snapshot,requirement:q,...getFields(get),level:get('level').value,useCode:!!v,...v,...extra};
    if(pinnedIds.length&&action==='resolve'&&!extra.ids&&input.level!=='L0')input.pinnedIds=pinnedIds;
    for(const b of output.querySelectorAll('button'))b.disabled=true;
    status.textContent='正在读取固定快照…';
    try{
      const result=await submit(api,base+'/context/'+action,input);
      if(req!==serial)return;
      status.textContent='';
      show(result);
      if(action==='evaluate')output.scrollIntoView({block:'nearest'});
    }catch(e){if(req===serial){
      status.className='cx-error';
      status.textContent=e.message;
      for(const b of output.querySelectorAll('button'))b.disabled=false;
    }}
    if(get('eval').open)history();
  }
  function show({packet,candidates,trace,expansions}){
    const m=packet.manifest,ev=trace.evaluation,entities=packet.entities||[],links=packet.mappings||[];
    const selected=new Set(entities.map(n=>n.id));
    const items=[...entities,...candidates.filter(n=>!selected.has(n.id))];
    const list=items.map(n=>`<label class="cx-item"><input type="checkbox" value="${esc(n.id)}" ${selected.has(n.id)?'checked':''}><span translate="no"><b>${esc(n.type)} · ${esc(n.label)}</b><small>${esc(n.id)}</small>${n.expression?`<code>${esc(n.expression)}</code>`:''}${n.branchEffect?`<small>${esc(n.branchEffect)}</small>`:''}</span></label>`).join('');
    const traceMetrics=metric('加载与映射',duration(trace.loadMs))+metric('召回与排序',duration(trace.searchMs))+metric('关联图谱',duration(trace.graphMs))+metric('组装知识包',duration(trace.packMs));
    output.innerHTML=`<section class="panel panel-body">
      <div class="cx-line"><h2>检索结果</h2><span class="cx-chip" translate="no">${esc(m.level)} · ${esc(m.status)} · ${esc(m.knowledgeState)}</span></div>
      <div class="cx-stats">${metric('本地耗时',duration(trace.ms))}${metric('估算 Token',m.estimatedTokens+' / '+m.budgetTokens)}${metric('候选数量',trace.candidates)}${metric('代码映射',links.length)}</div>
      ${ev?`<div class="cx-stats">${metric('Recall@5',pct(ev.recall5))}${metric('Recall@10',pct(ev.recall10))}${metric('首项倒数排名',ev.reciprocalRank.toFixed(3))}${metric('目标覆盖率',pct(ev.coverage))}</div>`:''}
      ${m.status==='budget_exceeded'?'<p class="cx-warn">完整规则组超过预算，仅返回目录。请勾选定义或提高预算。</p>':''}
      ${m.status==='no_match'?'<p class="cx-warn">未命中，请补充业务术语或代码符号。</p>':''}
      ${m.tiedCandidates?'<p class="cx-warn">存在同分候选，请核对处理范围。</p>':''}
      ${m.analysis?'<p>仅显示静态调用者，动态调用需另行核验。</p>':''}
      ${m.sourceIncluded?'<p class="cx-warn">当前 JSON 包含源码预览，请核对共享范围。</p>':''}
      ${m.truncated?'<p class="cx-warn">存在省略项，可查看 JSON 中的 omitted，或选中定义展开。</p>':''}
      ${m.unmapped?.length?'<p class="cx-warn">部分定义缺少可用代码映射。</p>':''}
      ${links.some(x=>!x.currentMatchesIndex)?'<p class="cx-warn">工作区源码与快照不一致或不可读。</p>':''}
      <div class="cx-columns"><div><h3>业务候选</h3><p>勾选定义后可展开或分析影响。下载内容以当前预览为准。</p>
      <div class="cx-list">${list}</div><div class="cx-row">
      <button id="cx-select" class="button" ${items.length?'':'disabled'}>按勾选生成</button>
      <button id="cx-expand" class="button" ${items.length?'':'disabled'}>展开证据</button>
      ${m.codeSnapshot?'<button id="cx-impact" class="button">影响分析</button><button id="cx-source" class="button">读取单个源码预览</button>':''}</div></div>
      <div><div class="cx-line"><h3>交付预览</h3><div class="cx-row"><button class="button" id="cx-copy">复制 JSON</button>
      <button class="button" id="cx-download">下载当前 JSON</button></div></div>
      <div class="cx-symbols" translate="no">${(packet.code?.nodes||[]).filter(n=>m.analysis||links.some(l=>l.nodeId===n.id)).map(n=>`<div>${esc(n.qualifiedName||n.name)}<small>${esc(n.filePath)} · L${esc(n.startLine)}</small></div>`).join('')}</div>
      <pre id="cx-json"></pre></div></div>
      <details><summary>检索过程</summary><div class="cx-stats">${traceMetrics}</div>
      <p><span>扩展词</span> <span translate="no">${esc(expansions.join(' · ')||'—')}</span></p>
      <code>${esc(trace.id)}</code><pre>${esc(JSON.stringify(candidates,null,2))}</pre></details></section>`;
    get('json').textContent=JSON.stringify(packet,null,2);
    get('download').onclick=()=>download(packet);
    get('copy').onclick=async()=>{try{await navigator.clipboard.writeText(JSON.stringify(packet));status.textContent='已复制'}catch(e){warning(status,e)}};
    const drill=(action,source=false)=>{
      const ids=[...output.querySelectorAll('input:checked')].map(n=>n.value);
      if(!ids.length){status.textContent='请先勾选相关定义。';return}
      run(action,{ids,...(action==='resolve'?{level:'L1'}:{}),...(source?{includeSource:true}:{})});
    };
    get('select').onclick=()=>drill('resolve');
    get('expand').onclick=()=>drill('expand');
    if(m.codeSnapshot){
      get('impact').onclick=()=>drill('impact');
      get('source').onclick=()=>drill('expand',true);
    }
  }
  for(const field of root.querySelectorAll('section input,section select,textarea'))field.addEventListener('input',clear);
  get('run').onclick=()=>run('resolve');
  get('score').onclick=()=>{
    if(!expected.size){status.textContent='请先选择期望定义。';return}
    get('level').value='L1';
    run('evaluate',{level:'L1',expectedIds:[...expected]});
  };
  try{
    const [cfg,tools]=await Promise.all([api('/context/settings'),api(base+'/agent/tools')]);
    setFields(get,cfg);
    for(const v of tools.codeSnapshots){
      if(versions.some(x=>x.codeSnapshot===v.codeSnapshot&&x.materialId===v.materialId))continue;
      versions.push({codeSnapshot:v.codeSnapshot,materialId:v.materialId});
      get('version').add(new Option(v.materialId+' · '+v.codeSnapshot,String(versions.length)));
    }
    if(cfg.useCode&&versions.length===1)get('version').value='1';
    if(cfg.useCode&&versions.length>1){
      get('version').add(new Option('请选择代码版本','choose'));
      get('version').value='choose';
      status.textContent='请明确选择代码版本或仅业务本体。';
    }
    if(draft.version){
      const index=versions.findIndex(v=>v.codeSnapshot===draft.version.codeSnapshot&&v.materialId===draft.version.materialId);
      if(index>=0)get('version').value=String(index+1);
    }
    if(draft.stage)get('stage').value=draft.stage;
    get('stage').onchange=()=>draft.stage=get('stage').value;
    get('run').disabled=false;
    if(draft.run&&host.isConnected){draft.run=false;await run('resolve')}
  }catch(e){warning(status,e)}
}
