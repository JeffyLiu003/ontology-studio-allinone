// Summarize measured usage. Never substitute estimates for missing usage.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const dir=process.argv[2];
const rows=JSON.parse(readFileSync(join(dir,'report.json'))).map(r=>{
  if(!r.requests.length||r.requests.some(c=>!c.usage||c.status!==200))throw Error('incomplete '+r.id);
  const sum=f=>r.requests.reduce((s,c)=>s+f(c.usage,c),0);
  return {task:r.id.slice(0,-2),group:r.id.at(-1),round:r.round,calls:r.requests.length,
    input:sum(u=>u.prompt_tokens),cached:sum(u=>u.prompt_cache_hit_tokens??u.prompt_tokens_details?.cached_tokens??0),
    output:sum(u=>u.completion_tokens),tokens:sum(u=>u.total_tokens),modelMs:sum((u,c)=>c.ms),
    responseMs:r.responseMs,withTestsMs:r.elapsedMs,passed:Number(!!r.check.passed),
    tools:r.tools.map(t=>t.name+'/'+t.status).join(' ')};
});
const fields=Object.keys(rows[0]);
writeFileSync(join(dir,'context.csv'),[fields.join(','),...rows.map(r=>fields.map(k=>r[k]).join(','))].join('\n')+'\n');
for(const task of ['all',...new Set(rows.map(r=>r.task))]){
 const totals={};
 for(const row of rows.filter(r=>task==='all'||r.task===task)){
   const t=totals[row.group]??={n:0};
   t.n++;
   for(const k of fields.slice(3,-1))t[k]=(t[k]||0)+row[k];
 }
 console.log(task,JSON.stringify(totals));
}
