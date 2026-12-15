import {esc} from './ui.js';

export function mountKnowledgePacket(host,data,api,selected,render){
  const wrapper=document.createElement('section');
  wrapper.className='panel panel-body';
  wrapper.innerHTML=`<h2>研发知识包 · JSON / MCP</h2>
    <p>输入需求，点击检索，再勾选相关定义。默认只返回业务知识，选择代码快照后可联合定位实现。</p>
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px">
      <label>研发阶段 <select class="field-input" id="kp-stage">
      <option value="analysis">需求分析</option><option value="design">架构设计</option>
      <option value="development" selected>开发</option><option value="testing">测试</option><option value="review">评审</option></select></label>
      <label>返回内容 <select class="field-input" id="kp-format"><option value="compact">精简</option><option value="detailed">详细</option></select></label>
      <label>估算 Token 预算 <input type="number" class="field-input" min="1000" max="16000" step="500" value="3000" id="kp-budget" style="width:115px"></label>
      <label>代码快照 <select class="field-input" id="kp-version"><option value="">仅业务本体</option></select></label>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0">
      <button class="button" id="kp-search">按需求检索</button><button class="button primary" id="kp-preview">预览知识包</button>
      <button class="button" id="kp-clear">清空选择</button>
      <button class="button" id="kp-download" disabled>下载当前 JSON</button>
      <a class="button" id="kp-archive" hidden download>下载整项目分片 ZIP</a>
    </div>
    <small>按 UTF-8 字节估算，不代表模型计费。ZIP 为两个快照的完整草稿，含规则与代码位置，不受当前勾选和预算限制。</small>
    <p id="kp-note" role="status"></p><div id="kp-results" style="max-height:270px;overflow:auto"></div>
    <pre id="kp-json" style="max-height:340px;overflow:auto;white-space:pre-wrap" hidden></pre>`;
  const get=id=>wrapper.querySelector('#kp-'+id),base='/projects/'+data.project.id;
  const requirement=host.querySelector('#coding-requirement'),depth=host.querySelector('#coding-depth');
  requirement.parentElement.after(wrapper);
  const snapshot=data.snapshot.id;
  let versions=[],serial=0;
  const version=()=>versions[Number(get('version').value)-1];
  function reset(){
    serial++;
    get('download').disabled=true;
    get('json').hidden=true;
    get('note').textContent='';
    const v=version();
    get('archive').hidden=!v;
    get('archive').style.display=v?'':'none';
    if(v)get('archive').href='/api'+base+'/agent/bundle?'+new URLSearchParams({snapshot,...v});
  }
  reset();
  api(base+'/agent/tools').then(d=>{
    versions=d.codeSnapshots;
    versions.forEach((v,i)=>get('version').add(new Option(v.materialId+' · '+v.codeSnapshot,String(i+1))));
    if(!versions.length)get('note').textContent='尚无代码快照，可先在代码图谱中构建。';
  }).catch(e=>get('note').textContent=e.message);
  for(const field of [requirement,depth,...wrapper.querySelectorAll('select,input')])field.addEventListener('input',reset);
  host.querySelector('#coding-options').addEventListener('change',()=>{
    reset();
    for(const el of get('results').querySelectorAll('input'))el.checked=selected.has(el.value);
  });
  requirement.addEventListener('input',()=>get('results').replaceChildren());
  get('clear').onclick=()=>{
    selected.clear();
    for(const el of get('results').querySelectorAll('input'))el.checked=false;
    render();reset();
  };
  get('results').onchange=e=>{
    if(e.target.checked)selected.add(e.target.value);else selected.delete(e.target.value);
    render();reset();
  };
  const run=async(search)=>{
    reset();
    const q=requirement.value.trim(),id=serial;
    if(!q){get('note').textContent='请先输入研发需求。';return}
    if(!search&&!selected.size){get('note').textContent='请先勾选相关定义。';return}
    const v=version();
    const path=search?'agent/search?snapshot='+snapshot:v?'codegraph/packet':'coding-context?snapshot='+snapshot;
    const body=search?{query:q,limit:20}:{ids:[...selected],requirement:q,ontologySnapshot:snapshot,...v,
      depth:Number(depth.value),format:get('format').value,budgetTokens:Number(get('budget').value),stage:get('stage').value};
    get('note').textContent='正在读取固定快照…';
    try{
      const result=await api(base+'/'+path,{method:'POST',body:JSON.stringify(body)});
      if(id!==serial)return;
      if(search){
        get('note').textContent='候选 '+result.total+' 项，按相关性展示前 20 项。';
        get('results').innerHTML=result.results.map(n=>`<label style="display:block;padding:6px"><input type="checkbox" value="${esc(n.id)}" ${selected.has(n.id)?'checked':''}> ${esc(n.label)} · ${esc(n.type)} <small>${esc(n.reasons.join(' / '))}</small></label>`).join('');
        return;
      }
      const m=(result.ontology||result).manifest;
      get('note').textContent=`估算 ${m.estimatedTokens} / ${m.budgetTokens} Token · 业务定义 ${(result.ontology||result).entities.length} · 代码映射 ${result.mappings?.length||0}`+
        (m.truncated?' · 有省略，详见 omitted。可缩小范围或提高预算。':'')+
        (v&&!result.mappings?.length?' · 当前定义未返回精确映射。':'')+
        (result.mappings?.some(x=>!x.currentMatchesIndex)?' · 工作区源码与快照不一致或不可读。':'');
      get('json').textContent=JSON.stringify(result,null,2);get('json').hidden=false;get('download').disabled=false;
      get('download').onclick=()=>{
        const a=document.createElement('a');a.download='knowledge-'+snapshot+'.json';
        a.href=URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}));
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
      };
    }catch(e){if(id===serial)get('note').textContent=e.message}
  };
  get('preview').onclick=()=>run(false);
  get('search').onclick=()=>run(true);
}
