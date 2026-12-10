import {CodeForceGraph} from './codegraph-force.js';
import {graphSlice} from './graph-model.js';
import {MODEL, esc} from './ui.js';

const modes = [['all','全部本体'],['domains','业务域'],['objects','对象关系']];
const evidenceOptions = [['code','源码结构'],['mapped','语义映射 · 待评审'],['ai','AI 补充 · 待评审'],['document','文档候选 · 待评审']];
export const ontologyDetailsEmpty = '<div class="cgx-detail-empty"><span aria-hidden="true">◎</span><h3>选择一个业务节点</h3><p>查看业务定义、关联、来源证据及评审状态。</p><p>拖动节点调整布局，滚轮缩放画布。</p></div>';

export function ontologyGraphStyle() {
  return {
    colors:{CTX:'#6a8297', ...Object.fromEntries(Object.entries(MODEL).map(([key,value])=>[key,value.color]))},
    legend:{CTX:'业务域', ...Object.fromEntries(Object.entries(MODEL).map(([key,value])=>[key,value.name]))}
  };
}

export function mountOntologyGraph(host, data, {mode, context, type, snapshots, snapshot, onSnapshot, onDetails, onOpen, onScope}) {
  const options = {mode, context, type, relation:'', evidence:'', focus:'', hops:1, direction:'both'};
  let chart, view, selected = '';
  const el = selector => host.querySelector(selector);
  const select = (id, label, emptyLabel, entries, value) =>
    `<select id="${id}" class="field-input" aria-label="${label}"><option value="">${emptyLabel}</option>${entries.map(([key,title])=>`<option value="${esc(key)}" ${key===value?'selected':''}>${esc(title)}</option>`).join('')}</select>`;

  host.innerHTML = `
    <header class="cgx-header">
      <div class="cgx-repository">
        <label>本体快照 ${select('ontology-snapshot','本体快照','当前最新快照',snapshots.map(s=>[s.id,s.id]),snapshot)}</label>
        <div class="cgx-actions"><button class="button small" data-route="workbench">项目建模工作台</button></div>
      </div>
      <div class="cgx-stats">${[['业务域',Object.keys(data.contexts).length],['模型节点',data.nodes.length],['关系',data.edges.length]].map(([label,count])=>`<div><strong>${count.toLocaleString()}</strong><span>${label}</span></div>`).join('')}</div>
      <details class="cgx-diagnostics"><summary>图谱说明</summary><p>业务本体记录业务域、对象、行为、规则及其关系。节点详情包含模型定义、证据和评审状态。图谱范围随快照与筛选条件变化。</p></details>
    </header>
    <div class="cgx-toolbar ontology-toolbar">
      <div class="cgx-levels" role="group" aria-label="本体视图">${modes.map(([key,label])=>`<button class="button small" data-mode="${key}">${label}</button>`).join('')}</div>
      ${select('ontology-domain','业务域','全部业务域',Object.entries(data.contexts),context)}
      ${select('ontology-model','模型类型','全部模型类型',Object.entries(MODEL).map(([k,m])=>[k,k+' '+m.name]),type)}
      ${select('ontology-relation','关系类型','全部关系',[...new Set(data.edges.map(e=>e.label))].sort().map(label=>[label,label]),'')}
      ${select('ontology-evidence','关系证据','全部证据',evidenceOptions,'')}
      <button class="button small cgx-reset">重置视图</button>
    </div>
    <div class="cgx-scope"><nav aria-label="图谱范围"><span id="ontology-scope"></span><button id="ontology-unfocus" hidden>退出邻域</button></nav><span id="ontology-count" aria-live="polite"></span></div>
    <div class="cgx-layout">
      <section class="cgx-stage" aria-label="业务本体图谱画布区域">
        <div id="graph-container" class="graph-panel cgx-canvas"></div>
        <div class="cgx-search-overlay">
          <form class="cgx-search-form" role="search"><input class="field-input" name="query" aria-label="搜索当前本体图谱" placeholder="搜索当前图中的业务对象、行为或规则…" autocomplete="off"><button class="button small">搜索</button><button class="button small" type="button" id="ontology-clear-search" aria-label="清除搜索">×</button></form>
          <div class="cgx-search-results" hidden aria-live="polite"></div>
        </div>
      </section>
      <aside id="ontology-graph-detail" class="cgx-detail" aria-label="业务节点详情">${ontologyDetailsEmpty}</aside>
    </div>`;

  const searchForm = el('.cgx-search-form');
  const results = el('.cgx-search-results');
  function clearSearch() {
    results.hidden = true;
    results.replaceChildren();
  }
  function clearSelection() {
    selected = '';
    chart?.clearSelection();
    el('#ontology-graph-detail').innerHTML = ontologyDetailsEmpty;
  }
  function focus(id) {
    options.focus = id;
    draw();
  }
  function draw() {
    chart?.destroy();
    chart = null;
    clearSearch();
    const canvas = el('#graph-container');
    view = graphSlice(data, {...options,type:options.mode==='all'?options.type:''});
    el('#ontology-count').textContent = `${view.nodes.length.toLocaleString()} 节点 · ${view.edges.length.toLocaleString()} 关系`;
    el('#ontology-scope').textContent = data.contexts[options.context] || '全部业务域';
    el('#ontology-unfocus').hidden = !options.focus;
    for(const button of host.querySelectorAll('[data-mode]')) {
      const active = button.dataset.mode === options.mode;
      button.classList.toggle('primary', active);
      button.setAttribute('aria-pressed', String(active));
    }
    el('#ontology-model').disabled = options.mode !== 'all';
    canvas.classList.add('cg-force-surface');
    if (!view.nodes.length) {
      canvas.innerHTML = '<p class="ontology-graph-empty" role="status">当前筛选范围没有节点，请调整业务域或模型类型。</p>';
      clearSelection();
      return;
    }
    chart = new CodeForceGraph(canvas, {
      ...view,
      nodes:view.nodes.map(n=>({...n,partition:{id:n.context}}))
    }, {
      ...ontologyGraphStyle(),
      onNodeSelect(node) { selected = node.id; clearSearch(); onDetails(node.id); },
      onClear:clearSelection,
      onOpen(node) { if (node.model==='CTX' && data.contexts[node.context]) setMode('all',node.context); else if(node.model==='M6') onOpen(node); else focus(node.id); }
    });
    if (!selected || !chart.selectById(selected,false,false)) clearSelection();
  }
  function setMode(nextMode, nextContext = options.context) {
    Object.assign(options,{mode:nextMode,context:nextContext,focus:''});
    el('#ontology-domain').value = nextContext;
    onScope(options);
    draw();
  }
  for (const button of host.querySelectorAll('[data-mode]')) button.onclick = () => setMode(button.dataset.mode);
  for (const [id,key] of [['domain','context'],['model','type'],['relation','relation'],['evidence','evidence']]) {
    el('#ontology-'+id).onchange = event => {
      options[key] = event.target.value;
      options.focus = '';
      onScope(options);
      draw();
    };
  }
  el('#ontology-snapshot').onchange = event => onSnapshot(event.target.value);
  el('#ontology-unfocus').onclick = () => focus('');
  el('.cgx-reset').onclick = () => {
    Object.assign(options,{mode:'all',context:'',type:'',relation:'',evidence:'',focus:'',hops:1,direction:'both'});
    for (const id of ['domain','model','relation','evidence']) el('#ontology-'+id).value = '';
    searchForm.reset();
    clearSelection();
    onScope(options);
    draw();
  };
  function search() {
    const query = searchForm.elements.query.value.trim().toLowerCase();
    if (!query) return clearSearch();
    const hits = view.nodes.filter(n=>[n.label,n.id,n.description,n.alias,n.endpoint].some(v=>JSON.stringify(v??'').toLowerCase().includes(query)));
    results.hidden = false;
    results.innerHTML = hits.slice(0,20).map(n=>`<button class="cgx-hit" data-ontology-hit="${esc(n.id)}">${esc(n.label)}<small>${esc(MODEL[n.model]?.name||'业务域')} · ${esc(data.contexts[n.context]||n.context||'')}</small></button>`).join('') || '<p>当前图中没有匹配的节点。</p>';
    if (hits.length>20) results.insertAdjacentHTML('beforeend',`<p>显示前 20 / ${hits.length} 项，请缩小关键词范围。</p>`);
  }
  searchForm.onsubmit = event => { event.preventDefault(); search(); };
  searchForm.elements.query.oninput = search;
  el('#ontology-clear-search').onclick = () => { searchForm.reset(); clearSearch(); searchForm.elements.query.focus(); };
  results.onclick = event => {
    const hit = event.target.closest('[data-ontology-hit]');
    if (hit) chart?.selectById(hit.dataset.ontologyHit,true);
  };
  host.addEventListener('keydown',event=>{if(event.key==='Escape') clearSearch();});
  draw();
  return {
    destroy:()=>chart?.destroy(),
    clearSelection,
    selectById(id) { selected = id; chart?.selectById(id,false,false); },
    focus(id,hops,direction) { if(!chart?.byId.has(id))return false; options.hops=hops; options.direction=direction; focus(id); return true; }
  };
}
