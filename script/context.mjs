import {parseArgs} from 'node:util';
import {writeFile} from 'node:fs/promises';

const {values:v,positionals}=parseArgs({allowPositionals:true,options:Object.fromEntries(
  ['project','port','stage','snapshot','baseline','materialId','codeSnapshot','output','budgetTokens'].map(key=>[key,{type:'string'}]))});
const {project,port='45991',output,budgetTokens,...opts}=v;
if(!/^[\w-]+$/.test(project||'')||!positionals.length||!/^\d+$/.test(port))throw Error('node script/context.mjs --project ID [--port 45991] [--output context.json] "研发需求"');
const response=await fetch(`http://127.0.0.1:${port}/api/v1/projects/${project}/context/resolve`,{
  method:'POST',redirect:'error',headers:{'content-type':'application/json'},
  body:JSON.stringify({...opts,requirement:positionals.join(' '),budgetTokens:budgetTokens===undefined?undefined:Number(budgetTokens)})});
const result=await response.json();
if(!response.ok)throw Error(result.error);
console.error(result.status,result.contextRef);
if(output)await writeFile(output,JSON.stringify(result.packet),{flag:'wx',mode:0o600});
else console.log(JSON.stringify(result.packet));
