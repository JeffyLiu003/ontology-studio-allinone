import {readFileSync} from 'node:fs';
export function agentInstaller(project,url){
 const root=new URL('../skills/ontology-context-init/',import.meta.url);
 const files={'.ontology-agent.json':JSON.stringify({url,projectId:project.id},null,2),'.opencode/skills/ontology-context-init/SKILL.md':readFileSync(new URL('SKILL.md',root),'utf8'),'.opencode/skills/ontology-context-init/scripts/ontology.mjs':readFileSync(new URL('scripts/ontology.mjs',root),'utf8')};
 const fragment='<!-- ontology-agent:start -->\n涉及业务规则、状态、权限、流程和查询契约的分析或修改，使用 ontology-context-init 技能动态查询本体平台，核对版本、来源及独立评审状态。工具：.opencode/skills/ontology-context-init/scripts/ontology.mjs。\n<!-- ontology-agent:end -->';
 return `#!/usr/bin/env node\nimport {mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync} from 'node:fs';\nimport {resolve,dirname} from 'node:path';\nconst target=realpathSync(resolve(process.argv[2]||'.'));\nconst expected=${JSON.stringify(project.path)};\nif(target!==realpathSync(expected))throw Error('请选择平台项目所对应的仓库目录');\nconst files=${JSON.stringify(files)};\nfor(const [name,content] of Object.entries(files)){const path=resolve(target,name);if(existsSync(path)&&readFileSync(path,'utf8')!==content)throw Error('已有不同内容，请先核对：'+name)}\nfor(const [name,content] of Object.entries(files)){const path=resolve(target,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,content)}\nconst path=resolve(target,'AGENTS.md'),old=existsSync(path)?readFileSync(path,'utf8'):'';if(!old.includes('<!-- ontology-agent:start -->'))writeFileSync(path,old+'\\n\\n'+${JSON.stringify(fragment)}+'\\n');\nconsole.log('已安装业务本体 Skill、查询工具及项目绑定。原有指令已保留。');\n`;
}

export function agentMcpInstaller(project,url){
 const root=new URL('../skills/ontology-context-init/mcp/',import.meta.url);
 const sources=Object.fromEntries(['server.mjs','project-tools.mjs'].map(name=>['.opencode/ontology-tools/'+name,readFileSync(new URL(name,root),'utf8')]));
 const fragment='<!-- ontology-mcp:start -->\n涉及业务分析与代码修改时，优先使用 ontology-local MCP 原生只读工具。首先 project_describe 获取项目及版本，再按需使用 ontology_search/context/evidence、code_search/symbol/neighbors/impact/evidence 和 development_context。固定快照或已发布基线；draft与候选影响不代表已批准或运行时完整。不猜命令与标识，不用shell替代已发现工具。平台不可用时按错误提示恢复，不盲目循环。旧 ontology-context-init Skill 作为兼容方式保留。\n<!-- ontology-mcp:end -->';
 return `#!/usr/bin/env node
import {mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,lstatSync} from 'node:fs';
import {resolve,dirname,sep} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
const prepareOnly=process.argv.includes('--prepare-only'),target=realpathSync(resolve(process.argv.slice(2).find(x=>x!=='--prepare-only')||'.'));
if(target!==realpathSync(${JSON.stringify(project.path)}))throw Error('请选择平台绑定的项目仓库目录');
const binding=${JSON.stringify({url,projectId:project.id})},files=${JSON.stringify(sources)};
const configPath=resolve(target,'.ontology-agent.json');
const entry={type:'local',codemode:false,command:[${JSON.stringify(process.execPath)},resolve(target,'.opencode/ontology-tools/server.mjs'),'--config',configPath]};
// 不穿透仓库中的符号链接写入文件或配置。
function safe(path){for(let p=path;p!==target;p=dirname(p)){if(!p.startsWith(target+sep))throw Error('路径越界');let link=false;try{link=lstatSync(p).isSymbolicLink()}catch{}if(link)throw Error('请先核对符号链接：'+p)}}
for(const name of [...Object.keys(files),'.ontology-agent.json','opencode.json','opencode.jsonc','.opencode/opencode.json','.opencode/opencode.jsonc','AGENTS.md'])safe(resolve(target,name));
if(existsSync(configPath)){const old=JSON.parse(readFileSync(configPath,'utf8'));if(old.url!==binding.url||old.projectId!==binding.projectId)throw Error('已有其他项目绑定，请人工核对，未修改文件')}else files['.ontology-agent.json']=JSON.stringify(binding,null,2)+'\\n';
if(!prepareOnly&&['.opencode/opencode.json','.opencode/opencode.jsonc'].some(n=>existsSync(resolve(target,n))))throw Error('检测到更高优先级的 .opencode 配置，请在配置中心复制 MCP 配置手工合并；自动安装未修改任何文件');
if(!prepareOnly&&existsSync(resolve(target,'opencode.jsonc')))throw Error('检测到 opencode.jsonc，请在配置中心复制 MCP 配置手工合并；自动安装未修改任何文件');
if(!prepareOnly){
const config=resolve(target,'opencode.json'),settings=existsSync(config)?JSON.parse(readFileSync(config,'utf8')):{};
if(!settings||typeof settings!=='object'||Array.isArray(settings))throw Error('opencode.json 必须是对象');
for(const o of [settings.mcp,settings.mcp?.servers])if(o!==undefined&&(!o||typeof o!=='object'||Array.isArray(o)))throw Error('MCP 配置格式冲突，请人工核对');
const old=settings.mcp?.servers?.['ontology-local'];
if(old&&!isDeepStrictEqual(old,entry))throw Error('已有不同的 ontology-local MCP 配置，请人工核对，未修改文件');
for(const [name,content]of Object.entries(files)){const path=resolve(target,name);if(existsSync(path)&&readFileSync(path,'utf8')!==content)throw Error('已有不同工具文件，请先备份核对：'+name)}
settings.mcp??={};settings.mcp.servers??={};settings.mcp.servers['ontology-local']=entry;
files['opencode.json']=JSON.stringify(settings,null,2)+'\\n';
}
const agents=resolve(target,'AGENTS.md'),text=existsSync(agents)?readFileSync(agents,'utf8'):'';
if(!text.includes('<!-- ontology-mcp:start -->'))files['AGENTS.md']=text+'\\n\\n'+${JSON.stringify(fragment)}+'\\n';
for(const [name,content]of Object.entries(files)){const path=resolve(target,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,content)}
console.log(prepareOnly?'已准备工具文件和项目绑定。请在配置中心复制 MCP 配置，手工合并到已有配置，然后重启 OpenCode。':'已安装项目级 MCP 只读工具。原 Skill、其他 MCP 与模型配置已保留。请重启该项目的 OpenCode 或重连 MCP。');
`;
}
