// Deterministic, non-overlapping module regions; no dependency edges are inferred.
export function blockLayout(nodes){
 const groups=new Map();for(const n of nodes){const key=n.partition?.id||n.context||'@root';if(!groups.has(key))groups.set(key,{id:key,name:n.partition?.name||key,nodes:[]});groups.get(key).nodes.push(n)}
 const ordered=[...groups.values()].sort((a,b)=>a.id.localeCompare(b.id)),cols=Math.max(1,Math.ceil(Math.sqrt(ordered.length)*1.3)),cellCols=Math.max(2,Math.ceil(Math.sqrt(Math.max(1,...ordered.map(g=>g.nodes.length))))),cellW=Math.max(250,cellCols*62+50),cellH=Math.max(180,cellCols*60+80),gap=42;
 const regions=ordered.map((g,i)=>{const x=(i%cols)*(cellW+gap),y=Math.floor(i/cols)*(cellH+gap),count=g.nodes.length,localCols=Math.max(1,Math.ceil(Math.sqrt(count))),localRows=Math.ceil(count/localCols);return {...g,x,y,w:cellW,h:cellH,positions:g.nodes.map((n,j)=>({id:n.id,x:x+cellW/2+(j%localCols-(localCols-1)/2)*62,y:y+65+(cellH-90)/2+(Math.floor(j/localCols)-(localRows-1)/2)*60}))}});
 return {regions,world:{w:cols*(cellW+gap)-gap,h:Math.max(1,Math.ceil(ordered.length/cols))*(cellH+gap)-gap}};
}

export function partitionColor(id){const colors=['#68bdb7','#9c8cdd','#71a9dc','#d3af72','#a3bd7a','#ca8caa','#82b7c9'];let hash=0;for(const c of String(id||''))hash=(hash*31+c.charCodeAt(0))>>>0;return colors[hash%colors.length]}
