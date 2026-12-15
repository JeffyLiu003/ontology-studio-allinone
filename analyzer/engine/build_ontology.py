# -*- coding: utf-8 -*-
"""Evidence-first static reverse modeling; no Java compilation or runtime assertions."""
from pathlib import Path
import re,json,hashlib,subprocess,os,sys
ROOT=Path(sys.argv[1]).resolve(); OUT=Path(sys.argv[2]).resolve(); OUT.mkdir(parents=True,exist_ok=True); Y=OUT/'yaml';Y.mkdir(exist_ok=True)
DOMAIN=os.environ.get('ONTOLOGY_DOMAIN','代码仓库业务本体'); nodes=[];edges=[]; seen=set()
from java_introspection import masked
CN=dict(iam='身份与用户',customer='客户',card='卡片',account='账户',transaction='交易与过账',authorization='授权',ledger='总账',reconciliation='对账与日终',payment='支付',billing='账单',limit='限额',fx='外汇',loan='贷款',fraud='欺诈风控',aml='反洗钱',dispute='争议',collections='催收',batch='批处理',reporting='报表',notification='通知',document='文档',workflow='流程',audit='审计',reference='参考数据',bff='客户全景',search='统一搜索',installment='分期',web='业务门户')
NAMES={'Customer':'客户','Card':'信用卡','CardXref':'卡客账映射','Account':'账户','AccountHold':'账户资金冻结','AccountProduct':'账户产品','TransactionRecord':'交易记录','PostingBatch':'过账批次','PostingLeg':'过账分录行','JournalEntry':'总账凭证','JournalLine':'凭证明细','LedgerAccount':'会计科目','AccountingPeriod':'会计期间','PaymentOrder':'支付指令','Statement':'账单','LimitDefinition':'限额定义','LoanApplication':'贷款申请','Loan':'贷款','RepaymentSchedule':'还款计划','AuthorizationCase':'授权明细','AuthorizationSummary':'授权汇总','CardFraudFlag':'卡片欺诈标记','ReconciliationRun':'对账运行','ReconciliationItem':'对账差异项','EodRun':'日终运行','User':'用户','FraudRule':'欺诈规则','FraudAlert':'欺诈告警','AmlAlert':'反洗钱告警','SanctionsEntry':'制裁名单条目','DisputeCase':'争议案件','DelinquencyCase':'催收案件','FxRate':'汇率','FxQuote':'外汇报价','FxConversion':'外汇兑换','JobDefinition':'批任务定义','JobRun':'批任务运行','ReportDefinition':'报表定义','ReportRun':'报表运行','NotificationTemplate':'通知模板','Notification':'通知','DocumentMetadata':'文档元数据','WorkflowDefinition':'工作流定义','WorkflowTask':'工作流任务','AuditEvent':'审计事件','ReferenceItem':'参考数据项','DailyTransaction':'日交易','TranCategoryBalance':'交易分类余额','TranType':'交易类型','TranCategory':'交易分类','PostingRule':'过账规则','PostingType':'过账类型'}
def evidence(p,line=1,excerpt=None):
 d={'path':str(p.relative_to(ROOT)),'line':line,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
 if excerpt:d['excerpt']=excerpt[:1800]
 return d
def node(id,label,model,ctx='',**kw):
 if id not in seen:nodes.append(dict(id=id,label=label,model=model,context=ctx,**kw));seen.add(id)
 return id
def edge(s,t,label,status='CODE',**kw):
 if s in seen and t in seen and s!=t and not any(e['source']==s and e['target']==t and e['label']==label for e in edges):edges.append(dict(source=s,target=t,label=label,status=status,**kw))
def model(t,**kw):return dict(model_type=t,version='1.0',domain=DOMAIN,modelingMode='REVERSE_ENGINEERED',**kw)
files=sorted((ROOT/'services').glob('*/src/main/java/**/*.java')); services=sorted(p for p in (ROOT/'services').iterdir() if p.is_dir());contexts={};texts={p:p.read_text() for p in files}
modules=re.findall(r'<module>services/(.*?)</module>',(ROOT/'pom.xml').read_text())
for s in services:
 c=s.name.removesuffix('-service').replace('reference-data','reference').replace('web-ui','web');contexts[s.name]=c
 node('CTX-'+c,CN.get(c,c),'CTX',c,status='CODE' if s.name in modules else 'WIP',description='父 POM 中的模块' if s.name in modules else '目录存在，未纳入父 POM',evidence=[evidence(s/'pom.xml')] if (s/'pom.xml').exists() else [])
CN={c:CN.get(c,c) for c in contexts.values()}
# Parse model declarations and fields, preserving source evidence. Persistence entities are candidate aggregate roots, not blindly all roots.
objs=[];vals=[];enums=[];byalias={}
for p,s in texts.items():
 if '/domain/model/' not in str(p) and not re.search(r'@Entity\b',masked(s)):continue
 c=contexts[p.relative_to(ROOT).parts[1]];alias=p.stem
 original=s;s=masked(s,False)
 enum=re.search(r'public enum \w+\s*\{([\s\S]*?)(?:;|\})',s)
 if enum:
  items=re.findall(r'\b([A-Z][A-Z0-9_]+)\s*(?:\([^;]*?\))?\s*(?:,|$)',enum[1]);enums.append(dict(id=f'DICT-{c}-{alias}',name=alias,context=c,values=items,evidence=[evidence(p)]));continue
 if not re.search(r'\b(?:class|record)\s+'+alias+r'\b',s):continue
 attrs=[]
 for m in re.finditer(r'((?:\s*@[\w.]+(?:\([^;]*?\))?\s*)*)private\s+(?!static\b)(?:final\s+)?([\w<>?,. ]+)\s+(\w+)\s*(?:=[^;]*)?;',s):
  ann,typ,name=m.groups();typ=typ.strip();mapped={'String':'String','BigDecimal':'Decimal','LocalDate':'Date','LocalDateTime':'DateTime','Instant':'DateTime','int':'Integer','long':'Integer','Integer':'Integer','Long':'Integer','boolean':'Boolean'}
  at=dict(name=name,label=name,type=mapped.get(typ,'Enum' if '@Enumerated' in ann else 'String'),javaType=typ,required=bool(re.search(r'nullable\s*=\s*false',ann)) or bool(re.search(r'@(Id|EmbeddedId)\b',ann)),sourceLine=s[:m.start(2)].count('\n')+1)
  attrs.append(at)
 statusfield=next((x for x in attrs if x['name'] in ('status','state')),None);life=[]
 if statusfield:
  # Resolve an explicitly imported state type in the same module, or its sibling declaration.
  state_type=statusfield['javaType']
  imported=re.search(r'\bimport\s+([\w.]+\.'+re.escape(state_type)+r')\s*;',masked(s))
  src=ROOT/'services'/p.relative_to(ROOT).parts[1]/'src/main/java'
  ep=src/(imported[1].replace('.','/')+'.java') if imported else p.parent/(state_type+'.java')
  if ep.is_file():
   values=re.search(r'\benum\s+\w+[^{]*\{([^;}]+)',masked(ep.read_text()))
   if values:life=re.findall(r'(?:^|,)\s*([A-Z][A-Z0-9_]+)\b',values[1])
 comments=re.search(r'/\*\*([\s\S]*?)\*/',original);desc=re.sub(r'\s*\*\s*',' ',re.sub(r'<[^>]+>|\{@link ([^}]+)\}',r'\1',comments[1])).strip()[:600] if comments else '由源码结构反向识别；业务名称/边界待评审'
 if re.search(r'@Entity\b',masked(s)):
  id=f'AGG-{c}-{alias}';obj=dict(id=id,name=NAMES.get(alias,alias),alias=alias,context=c,aggregateType='AGGREGATE_ROOT',description=desc,lifecycle=life,attributes=attrs,entities=[],valueObjects=[],invariants=[],evidence=[evidence(p,s[:s.index('public class')].count('\n')+1 if 'public class' in s else 1)],confidence='CODE_STRUCTURE',reviewRequired=True)
  objs.append(obj);byalias[(c,alias)]=obj;node(id,obj['name'],'M1',c,**{k:v for k,v in obj.items() if k not in ('id','name','context')});edge('CTX-'+c,id,'包含对象')
 else:
  v=dict(id=f'VO-{c}-{alias}',name=alias,context=c,immutable='record '+alias in s,attributes=attrs,evidence=[evidence(p)],description=desc);vals.append(v)
# child composition + scalar references
assocs=[]
for o in objs:
 c=o['context'];alias=o['alias']
 for v in vals:
  if v['context']==c and any(v['name'] in a['javaType'] for a in o['attributes']):o['valueObjects'].append(v)
refs={}
for o in objs:
 for a in o['attributes']:
  if a['name'].endswith('Id'):
   hits=[(v['context'],v['alias']) for v in objs if v['alias'].lower()==a['name'][:-2].lower()]
   if len(hits)==1:refs[a['name']]=hits[0]
for o in objs:
 for a in o['attributes']:
  if a['name'] not in refs:continue
  target=byalias.get((o['context'],o['alias'])) if a['name']=='reversalOf' else byalias.get(refs[a['name']]);
  if not target or target['id']==o['id']:continue
  a.update(type='AggregateRootRef',targetAggregate=target['id'])
  rel=dict(id='ASSOC-'+str(len(assocs)+1),sourceAggregate=o['id'],targetAggregate=target['id'],associationType='REFERENCE',referenceField=a['name'],cardinality='MANY_TO_ONE',evidence=o['evidence'],reviewRequired=True,description='标量标识语义映射；非数据库外键，基数按模型解释待评审')
  assocs.append(rel);edge(o['id'],target['id'],a['name']+' 引用','MAPPED',evidence=o['evidence'])
# Local guards belong in M1 invariants, NOT reusable M3 by default.
for o in objs:
 p=ROOT/o['evidence'][0]['path'];s=texts[p]
 for m in re.finditer(r'throw new (?:BusinessRuleException|ValidationException)\s*\(\s*"([^"\n]+)"([\s\S]*?)\);',s):
  o['invariants'].append(dict(name=m[1],description='源码拒绝条件（非完整形式化表达式）',sourceFragment=s[max(0,s.rfind('if (',0,m.start())):m.end()][-1100:],evidence=[evidence(p,s[:m.start()].count('\n')+1)]))
# Reusable policies/calculators M3
rules=[]
for p,s in texts.items():
 if '/domain/service/' not in str(p) and not p.stem.endswith(('Calculator','Policy','Validator')):continue
 declaration=re.search(r'\bpublic\s+(?:final\s+)?class\s+'+re.escape(p.stem)+r'\b',masked(s))
 if not declaration:continue
 c=contexts[p.relative_to(ROOT).parts[1]];rid='RULE-'+c+'-'+p.stem
 r=dict(id=rid,name=p.stem,declaredClass=p.stem,ruleType='CALCULATION' if 'Calculator' in p.stem else 'VALIDATION',description='源码中的领域策略/计算组件；表达式未转换为规则引擎 DSL',implementationType='JAVA',expression=None,formalizationStatus='SOURCE_BACKED_NOT_EXECUTABLE_DSL',inputParams=[],outputType='SeeJavaSignature',reusedBy=[],context=c,evidence=[evidence(p,s[:declaration.start()].count('\n')+1,s[declaration.start():declaration.start()+1600])]);rules.append(r);node(rid,p.stem,'M3',c,**{k:v for k,v in r.items() if k not in ('id','context')});edge('CTX-'+c,rid,'领域策略')
# endpoint behaviors: controller public methods and annotation evidence
beh=[];queries=[];screens=[]
for p,s in texts.items():
 s=masked(s,False)
 if not re.search(r'@(?:RestController|Controller)\b',masked(s)):continue
 c=contexts[p.relative_to(ROOT).parts[1]];base=re.search(r'@RequestMapping\(\s*(?:(?:path|value)\s*=\s*)?"([^"]+)"',s);base=base[1] if base else ''
 for m in re.finditer(r'@(Get|Post|Put|Patch|Delete)Mapping\b',masked(s)):
  tail=s[m.end():];end=re.search(r'\bpublic\s+([\w<>?,.\[\] ]+)\s+(\w+)\s*\(',tail)
  if not end:continue
  part=tail[:end.start()];path=re.match(r'\s*\(\s*(?:(?:path|value)\s*=\s*)?"([^"]*)"',part);url=base+(path[1] if path else '');method=m[1].upper();name=end[2];bid=f'{c}_{p.stem}_{name}';line=s[:m.start()].count('\n')+1
  if any(b['id']==bid for b in beh):bid+='_'+str(line)
  prior=s[s.rfind('Mapping',0,m.start())+7:m.start()];summary=re.findall(r'summary\s*=\s*"([^"]+)"',prior);label=summary[-1] if summary else f'{p.stem.removesuffix("Controller")} · {name}'
  candidates=[o for o in objs if o['context']==c and o['aggregateType']=='AGGREGATE_ROOT'];tokens=set(re.findall('[A-Z][a-z]+',p.stem))
  scores={o['id']:len(tokens & set(re.findall('[A-Z][a-z]+',o['alias']))) for o in candidates}
  matches=[key for key,score in scores.items() if score and score==max(scores.values())]
  owner=matches[0] if len(matches)==1 else None
  b=dict(id=bid,name=label,methodName=name,ownerEntity=owner,behaviorType='QUERY' if method=='GET' else 'COMMAND',triggerType='USER_ACTION',preconditions=[],postconditions=[],appliedRules=[],requiredPermissions=[],syncTriggers=[],endpoint=dict(method=method,path=url),context=c,ownershipStatus='NAME_MAPPED_REVIEW' if owner else 'READ_MODEL_OR_TECHNICAL',evidence=[evidence(p,line)],notes='REST 操作入口，不代表用户已实际执行；权限和事务需运行时另验')
  beh.append(b);node(bid,label,'M2',c,**{k:v for k,v in b.items() if k not in ('id','name','context')});edge(owner or 'CTX-'+c,bid,'提供行为');

 # Group API operations without claiming a corresponding user interface.
 bs=[b for b in beh if b['evidence'][0]['path']==str(p.relative_to(ROOT))]
 if bs:
  sid='UI-API-'+c+'-'+p.stem;screen=dict(screenId=sid,name=CN.get(c,c)+' / '+p.stem+' API 操作契约',screenType='LIST_MAINTENANCE',layout='[HTTP method + endpoint]\n[Parameters] [Response]',elements=[],actions=[dict(actionId='ACT-'+b['id'],name=b['name'],behaviorRef=b['id']) for b in bs],context=c,evidence=[evidence(p)],presentation='API_CONTRACT',notes='由 REST 入口形成的候选交互契约；未证明存在 Swagger UI 或实际业务页面。')
  screens.append(screen);node(sid,screen['name'],'MU',c,**{k:v for k,v in screen.items() if k not in ('name','context')});edge('CTX-'+c,sid,'API 操作契约');
  for b in bs:edge(sid,b['id'],'可调用')
# Physical REST dependency: configuration @Value and URLs only, not business object identity
integrations=[]
for p,s in texts.items():
 if '/infrastructure/client/' not in str(p):continue
 c=contexts[p.relative_to(ROOT).parts[1]]
 for service,tc in contexts.items():
  if re.search(r'[\"\']'+re.escape(service)+r'[\"\']',s) or (service+':' in ((ROOT/'services'/p.relative_to(ROOT).parts[1]/'src/main/resources/application.yml').read_text() if (ROOT/'services'/p.relative_to(ROOT).parts[1]/'src/main/resources/application.yml').exists() else '') and p.stem.lower().startswith(tc.replace('-',''))):
   integrations.append(dict(source=c,target=tc,evidence=[evidence(p)],type='REST_CLIENT'));edge('CTX-'+c,'CTX-'+tc,'REST 依赖',evidence=[evidence(p)])
roles=[]
flows=[]
from enrich_models import enrich
enrichment=enrich(ROOT,objs,vals,beh,rules,flows,screens,nodes,edges,node,edge,evidence,CN)
queries=enrichment['queries'];flows=enrichment['flows'];seen.clear();seen.update(n['id'] for n in nodes)

# reference evidence snippets for UI
for n in nodes:
 for e in n.get('evidence',[]):
  if 'excerpt' not in e and n.get('extraction')!='java-guard':
   lines=(ROOT/e['path']).read_text().splitlines();idx=e['line']-1;e['excerpt']='\n'.join(f'{j+1}: {lines[j]}' for j in range(max(0,idx-2),min(len(lines),idx+17)))
models={'m1-object-model.yaml':model('OBJECT',aggregates=[o for o in objs if o['aggregateType']=='AGGREGATE_ROOT'],entities=[o for o in objs if o['aggregateType']=='ENTITY'],valueObjectCatalog=vals,dictionaries=enums,associations=assocs),'m2-behavior-model.yaml':model('BEHAVIOR',behaviors=beh),'m3-rule-model.yaml':model('RULE',rules=rules),'m5-actor-model.yaml':model('ACTOR',actors=[],roles=roles,permissions=[],notes='没有虚构服务端 RBAC；角色权限需独立核验'),'m6-flow-model.yaml':model('FLOW',flows=flows),'m7-report-model.yaml':model('REPORT',query_reports=queries),'mu-ui-model.yaml':model('UI',application=dict(name=DOMAIN,menus=[dict(menuId='MENU-'+c,name=CN[c],children=[dict(menuId='MENU-'+s['screenId'],name=s['name'],screenRef=s['screenId']) for s in screens if s['context']==c]) for c in CN if any(s['context']==c for s in screens)]),screens=screens)}
# JSON serialization is valid YAML 1.2; convert to block YAML with local npm yaml if available in next step.
for name,m in models.items():(Y/name).write_text(json.dumps(m,ensure_ascii=False,indent=2))
checks=[]
def ck(name,ok,count):checks.append(dict(check=name,passed=bool(ok),count=count))
bids={b['id'] for b in beh};qids={q['id'] for q in queries};aids={o['id'] for o in objs};actions=[a for s in screens for a in s['actions']]
ck('M2 USER_ACTION → MU action coverage',all(any(a['behaviorRef']==b['id'] for a in actions) for b in beh),len(beh));ck('MU → M2 behavior existence',all(a['behaviorRef'] in bids for a in actions),len(actions));ck('M7 ↔ M2 one-to-one',all(sum(b.get('queryReportRef')==q['id'] and b['id']==q['behaviorRef'] for b in beh)==1 for q in queries),len(queries));ck('M6 behavior references',all(a.get('behaviorRef')in bids for f in flows for a in f['activities'] if 'behaviorRef'in a),sum(len(f['activities']) for f in flows));ck('M1 reference targets',all(a['targetAggregate']in aids for o in objs for a in o['attributes'] if 'targetAggregate'in a),len(assocs));ck('M2 syncTriggers references',all(t['ruleRef'] in {r['id'] for r in rules} and t['behaviorRef'] in bids for b in beh for t in b['syncTriggers']),sum(len(b['syncTriggers']) for b in beh));ck('Graph references',all(e['source']in seen and e['target']in seen for e in edges),len(edges));ck('Unique node identifiers',len(seen)==len(nodes),len(nodes))
from validate_models import validate
checks.extend(validate(models,nodes,edges))
if not all(c['passed'] for c in checks):
 (OUT/'validation.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2))
 raise SystemExit('Model validation failed; inspect ontology/validation.json')
limits=['本结果是源码反向建模基线，未经过需求探索人工确认；不声明业务规格已完整。','聚合边界按持久化结构和语义进行初判；外键语义与基数需要领域专家复核。','M3 记录源代码中的静态条件、结果和策略候选，未验证运行时适用性。','M2恢复静态应用调用链；M6依据源码生成，Java谓词为解释视图，非可执行流程配置。','M7恢复可识别的查询契约；同名候选映射保留待评审，不是已经证明的列级血缘。','MU API 操作契约分组用于入口追溯；门户页面尚未逐按钮绑定；API 可调用不等于门户支持。','M5 未从源码确认角色体系。MU 仅描述候选 API 交互契约。','未纳入父构建的模块和缺失的流程/报表不补造。各模块支持范围见coverage。','未运行 Maven 测试或业务环境；图中 CODE 表示静态源码证据，不表示运行验证成功。']
manifest=dict(model_type='MANIFEST',version='1.0',domain=DOMAIN,framework='ontology_modeling_framework_v9.md',model_files=list(models),source_root=str(ROOT),source_commit=os.environ.get('ONTOLOGY_COMMIT','unavailable'),source_status='源码只读快照；不执行仓库脚本或Git工作区钩子',scope='STATIC_REVERSE_MODELING_BASELINE',complete=False,limitations=limits,validation=checks)
(Y/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2));(OUT/'validation.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2));data=dict(nodes=nodes,edges=edges,contexts=CN,manifest=manifest,counts=dict(services=len(services),objects=len(objs),behaviors=len(beh),rules=len(rules),queries=len(queries),flows=len(flows),lifecycleFlows=sum(f.get('modelingLevel')=='BUSINESS_LIFECYCLE'for f in flows),screens=len(screens)),models=models,coverage=enrichment['coverage'],extractionIssues=enrichment['extractionIssues']);(OUT/'ontology-data.json').write_text(json.dumps(data,ensure_ascii=False,indent=2));print(json.dumps(data['counts']));print(checks)
