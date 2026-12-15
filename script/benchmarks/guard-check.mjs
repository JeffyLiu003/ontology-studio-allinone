import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function verify(spec,answer,cwd){
  // Neither prose before the code block nor a partial final answer counts as a Java statement.
  const type=spec.enumType;
  if(typeof type!=='string'||!/^[A-Z][A-Za-z0-9_]*$/.test(type))return {passed:false,error:'GRAMMAR'};
  const allowed=new Set(['status','true','false','null',...spec.states.map(s=>type+'.'+s)]);
  if(!spec.states.every(s=>typeof s==='string'&&/^[A-Z][A-Z0-9_]*$/.test(s)))return {passed:false,error:'GRAMMAR'};
  // Ignore quoted returns from unrelated methods, e.g. an error enum, never choose by expected answer.
  const statements=[...answer.matchAll(/\breturn\s+([\w\s=!.&|()]+);/g)].map(x=>x[1].trim())
    .filter(value=>(value.match(/[\w.]+/g)||[]).every(word=>allowed.has(word)));
  if(new Set(statements).size!==1)return {passed:false,error:'FORMAT'};
  const expr=statements[0];
  if(!expr || expr.length>300 || !/^[\w\s=!.&|()]+$/.test(expr))return {passed:false,error:'FORMAT'};
  if(/(?<!!)(?<!=)=(?!=)|(?<!&)&(?!&)|(?<!\|)\|(?!\|)/.test(expr))return {passed:false,error:'GRAMMAR'};
  const java=`class Check {
    enum ${type} { ${spec.states.join(',')} }
    static boolean eligible(${type} status){return ${expr};}
    public static void main(String[] args){for(${type} s:${type}.values())if(eligible(s)) System.out.println(s);}
  }`;
  writeFileSync(join(cwd,'Check.java'),java);
  try{
    execFileSync('javac',['-proc:none','Check.java'],{cwd,timeout:12000,stdio:'pipe'});
    const actual=execFileSync('java',['-cp','.','Check'],{cwd,encoding:'utf8',timeout:4000}).trim().split(/\s+/).filter(Boolean);
    return {compiled:true,expr,passed:JSON.stringify(actual.sort())===JSON.stringify([...spec.expected].sort()),actual};
  }catch{return {compiled:false,passed:false,error:'JAVA'}}
}
