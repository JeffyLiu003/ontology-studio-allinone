# coding: utf-8
from pathlib import Path
import json,re,subprocess,time,hashlib
root=Path(__file__).resolve().parents[2];base=root/'.runtime/benchmarks/payment-knowledge-20261112';gold=root/'.runtime/demos/opencode-rd-20261112/repository/services/payment-service/src/test/java/com/carddemo/payment/application/BatchSettlementServiceTest.java'
allowed={'src/main/java/com/carddemo/payment/application/BatchSettlementService.java','src/main/java/com/carddemo/payment/interfaces/rest/BatchSettlementController.java','src/test/java/com/carddemo/payment/application/AiBatchSettlementTest.java'}
for name in ['A1','B1','C1','B2','C2','A2']:
 d=base/name;out=d/'first-pass-result.json'
 if out.exists():continue
 events=[json.loads(l) for l in (d/'round-1.events.jsonl').read_text().splitlines()];texts=[e['part']['text'] for e in events if e.get('type')=='text'];packet=None;normalizations=[]
 for text in texts[::-1]:
  for candidate in [text.strip()]+re.findall(r'```(?:json)?\s*([\s\S]*?)\s*```',text,re.S)[::-1]:
   try:
    obj=json.loads(candidate)
    if isinstance(obj.get('files'),list):packet=obj;break
   except:pass
  if packet:break
 result={'id':name,'group':name[0],'phase':'first-generation-only','calls':len([e for e in events if e.get('type')=='step_start']),'passed':False}
 if not packet:result['error']='No complete implementation in first agent run'
 else:
  try:
   assert len(packet['files'])==3 and {f['path'] for f in packet['files']}==allowed
   for f in packet['files']:
    text=f['content']
    if '\n' not in text and '\\n' in text:
     text=json.loads('"'+text+'"');normalizations.append(f['path'])
    p=d/'repository/services/payment-service'/f['path'];p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
   test=d/'repository/services/payment-service/src/test/java/com/carddemo/payment/application/BatchSettlementAcceptanceTest.java';assert test.read_text()==gold.read_text().replace('class BatchSettlementServiceTest {','class BatchSettlementAcceptanceTest {')
   start=time.monotonic()
   with (d/'first-pass-tests.log').open('w') as log:proc=subprocess.run(['mvn','-o','-f',str(d/'repository/services/payment-service/pom.xml'),'clean','test'],cwd=d/'repository',stdout=log,stderr=subprocess.STDOUT,timeout=180)
   result.update({'testExitCode':proc.returncode,'testMs':(time.monotonic()-start)*1000,'representationNormalizations':normalizations});suites=[]
   import xml.etree.ElementTree as ET
   for p in (d/'repository/services/payment-service/target/surefire-reports').glob('TEST-*.xml'):
    a=ET.parse(p).getroot().attrib;suites.append({'name':a['name'],**{k:int(a.get(k,0)) for k in ['tests','errors','failures','skipped']}})
   result['suites']=suites;hidden=next((s for s in suites if s['name'].endswith('.BatchSettlementAcceptanceTest')),None);result['passed']=proc.returncode==0 and hidden is not None and hidden['tests']==12 and hidden['errors']==0 and hidden['failures']==0
  except Exception as e:result['error']=str(e)
 out.write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps({'trial':name,'firstPass':result['passed'],'calls':result['calls'],'error':result.get('error')},ensure_ascii=False),flush=True)
