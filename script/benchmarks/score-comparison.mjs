// Re-score saved responses uniformly without running a model or executing files in the trial directory.
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {verify} from './guard-check.mjs';

const dir=resolve(process.argv[2]);
const cases=JSON.parse(readFileSync(process.argv[3]||join(import.meta.dirname,'guard-cases.json')));
const reports=JSON.parse(readFileSync(join(dir,'report.json')));
const scored=[];
for(const r of reports){
  const spec=cases.find(c=>c.name===r.id.slice(0,-2));
  if(!spec||!/^[A-G]-[a-zA-Z0-9]+$/.test(r.trial))throw Error('缺少验证样例或实验标识');
  const {answer}=JSON.parse(readFileSync(join(dir,r.trial,'diagnostic.txt')));
  const temp=mkdtempSync(join(tmpdir(),'guard-check-'));
  let check;
  try{check=verify(spec,answer,temp)}finally{rmSync(temp,{recursive:true,force:true})}
  const calls=r.requests;
  const sum=fn=>calls.every(c=>c.usage)?calls.reduce((a,c)=>a+fn(c.usage),0):null;
  scored.push({id:r.id,model:r.model,snapshot:r.snapshot,codeSnapshot:r.codeSnapshot,attached:!!r.attached,
    tools:r.tools,calls:calls.length,prompt:sum(u=>u.prompt_tokens),cached:sum(u=>u.prompt_tokens_details?.cached_tokens||0),
    completion:sum(u=>u.completion_tokens),tokens:sum(u=>u.total_tokens),firstContentMs:calls[0]?.firstContentMs??null,
    modelMs:calls.reduce((a,c)=>a+c.ms,0),responseMs:r.responseMs,elapsedMs:r.elapsedMs,check,error:r.error});
}
writeFileSync(join(dir,'scored.json'),JSON.stringify(scored,null,2)+'\n');
console.table(scored.map(r=>({id:r.id,calls:r.calls,tokens:r.tokens,cache:r.cached,time:r.elapsedMs,first:r.firstContentMs,pass:r.check.passed,error:r.error||r.check.error})));
