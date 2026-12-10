import {directoryLayout, directoryAnchorForce} from './directory-layout.js';
import {esc} from './ui.js';
const PALETTE={CLASS:'#268492',INTERFACE:'#c36738',ENUM:'#577e38',METHOD:'#ad4f70',FUNCTION:'#586db8',FILE:'#6a8ca2',ROUTE:'#9b6abd'};
export class CodeForceGraph{
 constructor(el,data,options){this.el=el;this.data=data;this.options=options;this.dead=false;this.labels=false;this.selected='';this.hovered='';this.byId=new Map();this.reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');const palette=options.colors||PALETTE;const modelName=key=>options.legend?.[key]?.name||options.legend?.[key]||key.toLowerCase();this.neighbours=new Map(data.nodes.map(n=>[n.id,new Set()]));this.degree=new Map(data.nodes.map(n=>[n.id,0]));for(const e of data.edges){this.neighbours.get(e.source)?.add(e.target);this.neighbours.get(e.target)?.add(e.source);this.degree.set(e.source,(this.degree.get(e.source)||0)+1);this.degree.set(e.target,(this.degree.get(e.target)||0)+1)}
 el.classList.add('cg-force-surface');el.innerHTML='<div class="cg-force-host"></div><div class="cg-force-controls"><button aria-label="放大图谱">＋</button><button aria-label="缩小图谱">−</button><button aria-label="适应画布">适应</button><button aria-label="切换全部标签">标签</button><button aria-label="全屏显示图谱">全屏</button></div><div class="cg-force-legend"></div><div class="cg-force-status" role="status">正在计算自然拓扑布局…</div>';
 const host=el.querySelector('.cg-force-host'),keys=[...new Set(data.nodes.map(n=>n.partition?.id||''))],gold=2.399963;
 const directory=options.directoryMode ? directoryLayout(data.nodes,options.scope) : null;
 const labelBoxes=[];
 const nodes=data.nodes.map((n,i)=>{const group=keys.indexOf(n.partition?.id||''),a=group*gold,r=Math.sqrt(group)*130;const node={...n,x:Math.cos(a)*r+Math.cos(i*gold)*Math.sqrt(i%90)*9,y:Math.sin(a)*r+Math.sin(i*gold)*Math.sqrt(i%90)*9};if(directory)Object.assign(node,directory.get(n.id));this.byId.set(n.id,node);return node});const top=new Set([...nodes].sort((a,b)=>this.degree.get(b.id)-this.degree.get(a.id)).slice(0,12).map(n=>n.id)),end=e=>typeof e==='object'?e.id:e,color=n=>palette[n.model]||'#82949c',radius=n=>directory ? Math.min(16,4+Math.log2(1+(n.members||1))*1.1) : Math.min(10,2.3+Math.sqrt(this.degree.get(n.id)||0)*.5),active=()=>this.dragged||this.hovered||this.selected,linked=e=>{const a=active();return a&&(end(e.source)===a||end(e.target)===a)},lit=n=>!active()||active()===n.id||this.neighbours.get(active())?.has(n.id);
 const chart=this.chart=new window.ForceGraph(host).width(el.clientWidth).height(el.clientHeight).backgroundColor('#ffffff').nodeRelSize(1).nodeVal(n=>radius(n)**2).nodeColor(n=>color(n)).nodeLabel(n=>{const div=document.createElement('div');div.textContent=(directory?n.id:n.label)+' · '+modelName(n.model);return div}).nodeCanvasObject((n,ctx,scale)=>{ctx.beginPath();ctx.arc(n.x,n.y,Math.max(radius(n),2.1/scale),0,Math.PI*2);ctx.fillStyle=lit(n)?color(n):'#e9edef';ctx.fill();if(n.id===this.selected){ctx.strokeStyle='#7757ae';ctx.lineWidth=2/scale;ctx.beginPath();ctx.arc(n.x,n.y,radius(n)+4/scale,0,Math.PI*2);ctx.stroke()}if((active()?lit(n):this.labels||(directory?n.representative:top.has(n.id))||scale>2.5)){const caption=n.caption||n.label,text=caption.length>32?caption.slice(0,16)+'…'+caption.slice(-15):caption,size=12/scale;ctx.font=`500 ${size}px system-ui`;if(directory&&!active()&&!this.labels){
   const half=ctx.measureText(text).width/2+3/scale, y=n.y+radius(n)+3/scale;
   const box={left:n.x-half,right:n.x+half,top:y,bottom:y+size+2/scale};
   if(labelBoxes.some(b=>b.left<box.right&&b.right>box.left&&b.top<box.bottom&&b.bottom>box.top))return;
   labelBoxes.push(box);
 }ctx.textAlign='center';ctx.textBaseline='top';ctx.lineWidth=3/scale;ctx.strokeStyle='#ffffffed';ctx.strokeText(text,n.x,n.y+radius(n)+3/scale);ctx.fillStyle='#42464f';ctx.fillText(text,n.x,n.y+radius(n)+3/scale)}}).nodePointerAreaPaint((n,color,ctx,scale=1)=>{ctx.fillStyle=color;ctx.beginPath();ctx.arc(n.x,n.y,Math.max(radius(n),3.2/scale),0,Math.PI*2);ctx.fill()}).linkColor(e=>active()?linked(e)?'#799caa':'#e9edef40':'#bcc9cf8c').linkWidth(e=>linked(e)?1.7:.65).linkDirectionalParticles(e=>linked(e)&&!this.reducedMotion.matches?2:0).linkDirectionalParticleWidth(2).linkDirectionalParticleColor(()=> '#7864b4').linkDirectionalParticleSpeed(.006).linkLabel(e=>esc(e.label)).onNodeHover(n=>{this.hovered=n?.id||'';this.redraw()}).onNodeClick(n=>{const now=performance.now();if(this.lastClick?.id===n.id&&now-this.lastClick.time<320){this.lastClick=null;options.onOpen?.(n);return}this.lastClick={id:n.id,time:now};this.selected=n.id;this.redraw();options.onNodeSelect?.(n)}).onBackgroundClick(()=>{this.selected='';this.redraw();options.onClear?.()}).onNodeDrag((node,delta)=>{
   this.moved=true;
   if(!directory)return;
   if(this.dragged!==node.id){
     this.dragged=node.id;
     el.querySelector('.cg-force-status').textContent='正在拖动目录节点';
     this.redraw();
   }
   // The drag delta is incremental and already expressed in graph coordinates.
   for(const id of this.neighbours.get(node.id)||[]){
     const peer=this.byId.get(id);
     if(peer && peer.fx==null && peer.fy==null){
       peer.x+=delta.x*.24;
       peer.y+=delta.y*.24;
     }
   }
 }).onNodeDragEnd(()=>{
   this.moved=true;
   if(directory){
     this.dragged='';
     el.querySelector('.cg-force-status').textContent='正在调整相邻节点…';
     this.redraw();
   }
 }).cooldownTicks(nodes.length>800?180:240).d3VelocityDecay(.38);
 if(directory){chart.onRenderFramePre(()=>{labelBoxes.length=0});chart.d3Force('directoryAnchors',directoryAnchorForce(directory));}
 chart.d3Force('charge').strength(directory?-150:-34).distanceMax(360);chart.d3Force('link').distance(directory?85:32).strength(directory ? .13 : .22);let ticks=0,fitted=false;chart.onEngineTick(()=>{if(!this.moved&&++ticks===65)chart.zoomToFit(this.reducedMotion.matches?0:600,70)}).onEngineStop(()=>{if(!this.moved&&!fitted){chart.zoomToFit(this.reducedMotion.matches?0:400,65);fitted=true}el.querySelector('.cg-force-status').textContent='布局已稳定 · 拖动节点 / 滚轮缩放'});chart.graphData({nodes,links:data.edges.map(e=>({...e}))});
 el.querySelector('.cg-force-legend').innerHTML=Object.entries(palette).filter(([k])=>nodes.some(n=>n.model===k)).map(([k,c])=>`<span><i style="background:${c}"></i>${esc(modelName(k))}</span>`).join('');const buttons=el.querySelectorAll('.cg-force-controls button');buttons[0].onclick=()=>chart.zoom(chart.zoom()*1.35,250);buttons[1].onclick=()=>chart.zoom(chart.zoom()/1.35,250);buttons[2].onclick=()=>chart.zoomToFit(400,60);buttons[3].onclick=()=>{this.labels=!this.labels;this.redraw()};buttons[4].onclick=async()=>{if(document.fullscreenElement===el)await document.exitFullscreen();else await el.requestFullscreen()};this.observer=new ResizeObserver(()=>{chart.width(el.clientWidth).height(el.clientHeight)});this.observer.observe(el);
 }
 redraw(){if(!this.dead)this.chart.nodeColor(this.chart.nodeColor())}
 clearSelection(){this.selected='';this.hovered='';this.redraw()}
 selectById(id,center=false,notify=true){const n=this.byId.get(id);if(!n)return false;this.selected=id;this.redraw();if(notify)this.options.onNodeSelect?.(n);if(center){this.chart.centerAt(n.x,n.y,400);this.chart.zoom(1.5,400)}return true}
 destroy(){this.dead=true;this.observer.disconnect();this.chart._destructor();this.el.classList.remove('cg-force-surface');this.el.innerHTML=''}
}
