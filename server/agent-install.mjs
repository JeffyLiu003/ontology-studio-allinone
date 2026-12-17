import {readFileSync} from 'node:fs';
// Only replace known, unmodified platform releases. Unknown local edits stop the entire install.
const skillPath='.opencode/skills/ontology-context-init/SKILL.md';
const cliPath='.opencode/skills/ontology-context-init/scripts/ontology.mjs';
const releases={
  [skillPath]:['30362b421fd85a6cbef31f95fe67638788d806b2d5c653289217a8df99cdce01','50140201e623f46deaede778963a4bfd6145db158614ccee66694b4b9c0fa9d5','cc4562ed2078c222b83de5f10cf383365fa793cb7336f274dad15a144fcd903f'],
  [cliPath]:['34e60c1915f806a947f6199a7280fc7b9b6c0da009e9a51a841ad494df33ef62','3305a793f98ac89a7fe4a51ecaf366a1a03555325e457d2a9bd3201695f8c752','974bd8cfea4ab356ee0e539657faa06fb0914744654f30b9d46119a89e954079'],
  '.opencode/ontology-tools/server.mjs':['3fce739ad8f2e6c1ff50b24ebe4b294548ae26190e34d35150c7396f3ec70bec','25d19d74fb0a7959427361d31347ee1685453af7c19dd19921653d030bbd6539'],
  '.opencode/ontology-tools/project-tools.mjs':['7fc2f7115f5f7529f9e9e0f883b64d748b426d3d985f4bc8be90a2085f51a4fd','517785bcb24b3f54f6a1eb39d8d92687712592c4233a65a3f76b5a7536dbc84d']
};

export const agentInstaller=(project,url)=>installer(project,url,false);
export const agentMcpInstaller=(project,url,compact=false)=>installer(project,url,true,compact);

function installer(project,url,mcp,compact=false){
 const root=new URL('../skills/ontology-context-init/',import.meta.url);
 const file=name=>readFileSync(new URL(name,root),'utf8');
 const sources={[skillPath]:file('SKILL.md'),[cliPath]:file('scripts/ontology.mjs')};
 if(mcp)for(const name of ['server.mjs','project-tools.mjs'])sources['.opencode/ontology-tools/'+name]=file('mcp/'+name);
 const fragment=mcp?'<!-- ontology-mcp:start -->\n仅处理业务规则、契约和代码影响时使用 ontology-context-init，优先使用 ontology-local MCP 原生只读工具。新需求优先 context_resolve，按需 context_expand 或 context_impact；传统工具先 project_describe 获取项目及版本，再按需使用 ontology_search/context/evidence、code_search/symbol/neighbors/impact/evidence 和 development_context。固定快照或已发布基线；draft与候选影响不代表已批准或运行时完整。不猜命令与标识，不用shell替代已发现工具。平台不可用时按错误提示恢复，不盲目循环。按研发阶段选择 stage，先 compact 后按需取证。\n<!-- ontology-mcp:end -->':
  '<!-- ontology-agent:start -->\n涉及业务规则、状态、权限、流程和查询契约的分析或修改，使用 ontology-context-init 技能动态查询本体平台，核对版本、来源及独立评审状态。工具：.opencode/skills/ontology-context-init/scripts/ontology.mjs。\n<!-- ontology-agent:end -->';
 return `#!/usr/bin/env node
import {mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,lstatSync} from 'node:fs';
import {resolve,dirname,sep} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
const releases=${JSON.stringify(releases)};
const mcp=${mcp};
const prepareOnly=process.argv.includes('--prepare-only'),target=realpathSync(resolve(process.argv.slice(2).find(x=>x!=='--prepare-only')||'.'));
if(target!==realpathSync(${JSON.stringify(project.path)}))throw Error('请选择平台绑定的项目仓库目录');
const binding=${JSON.stringify({url,projectId:project.id})},files=${JSON.stringify(sources)};
const configPath=resolve(target,'.ontology-agent.json');
const entry={type:'local',codemode:false,command:[${JSON.stringify(process.execPath)},resolve(target,'.opencode/ontology-tools/server.mjs'),'--config',configPath${compact?",'--scope','context'":""}]};
// 不穿透仓库中的符号链接写入文件或配置。
function safe(path){for(let p=path;p!==target;p=dirname(p)){if(!p.startsWith(target+sep))throw Error('路径越界');let link=false;try{link=lstatSync(p).isSymbolicLink()}catch{}if(link)throw Error('请先核对符号链接：'+p)}}
for(const name of [...Object.keys(files),'.ontology-agent.json','opencode.json','opencode.jsonc','.opencode/opencode.json','.opencode/opencode.jsonc','AGENTS.md'])safe(resolve(target,name));
if(existsSync(configPath)){const old=JSON.parse(readFileSync(configPath,'utf8'));if(old.url!==binding.url||old.projectId!==binding.projectId)throw Error('已有其他项目绑定，请人工核对，未修改文件')}else files['.ontology-agent.json']=JSON.stringify(binding,null,2)+'\\n';
for(const [name,content] of Object.entries(files)){
 const path=resolve(target,name);
 if(!existsSync(path))continue;
 const current=readFileSync(path,'utf8');
 if(current===content)continue;
 if(!releases[name]?.includes(createHash('sha256').update(current).digest('hex')))throw Error('已有不同工具文件，请先备份核对：'+name);
}
if(mcp&&!prepareOnly){
if(['.opencode/opencode.json','.opencode/opencode.jsonc'].some(n=>existsSync(resolve(target,n))))throw Error('检测到更高优先级的 .opencode 配置，请在配置中心复制 MCP 配置手工合并；自动安装未修改任何文件');
if(existsSync(resolve(target,'opencode.jsonc')))throw Error('检测到 opencode.jsonc，请在配置中心复制 MCP 配置手工合并；自动安装未修改任何文件');
const config=resolve(target,'opencode.json'),settings=existsSync(config)?JSON.parse(readFileSync(config,'utf8')):{};
if(!settings||typeof settings!=='object'||Array.isArray(settings))throw Error('opencode.json 必须是对象');
for(const o of [settings.mcp,settings.mcp?.servers])if(o!==undefined&&(!o||typeof o!=='object'||Array.isArray(o)))throw Error('MCP 配置格式冲突，请人工核对');
const old=settings.mcp?.servers?.['ontology-local'];
if(old&&!isDeepStrictEqual(old,entry))throw Error('已有不同的 ontology-local MCP 配置，请人工核对，未修改文件');
settings.mcp??={};settings.mcp.servers??={};settings.mcp.servers['ontology-local']=entry;
files['opencode.json']=JSON.stringify(settings,null,2)+'\\n';
}
const agents=resolve(target,'AGENTS.md'),text=existsSync(agents)?readFileSync(agents,'utf8'):'';
if(!text.includes('${mcp?'<!-- ontology-mcp:start -->':'<!-- ontology-agent:start -->'}'))files['AGENTS.md']=text+'\\n\\n'+${JSON.stringify(fragment)}+'\\n';
for(const [name,content]of Object.entries(files)){const path=resolve(target,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,content)}
console.log(!mcp?'已安装项目级 Skill 和 CLI。':prepareOnly?'已准备工具文件和项目绑定，请手工合并 MCP 配置。':'已安装项目级 MCP、Skill 和 CLI，保留其他配置。请重启 OpenCode 或重连 MCP。');
`;
}
