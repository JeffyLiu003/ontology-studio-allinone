import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,readFileSync,cpSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,resolve,join,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {createStudio} from '../server/index.mjs';

// Read-only production input; every decision and publication goes into a temporary DB.
export async function paymentFixture({runtime=resolve('.runtime')}={}){
 const db=new DatabaseSync(join(runtime,'studio.sqlite'),{readOnly:true});let p,s,raw;
 try{p=db.prepare("SELECT * FROM projects WHERE name='card-demo-11models' AND modeling_method='eleven'").get();if(!p)throw Error('未找到十一模型CardDemo项目');s=db.prepare('SELECT * FROM snapshots WHERE id=?').get(p.active_snapshot);const file=isAbsolute(s.filename)?s.filename:join(runtime,s.filename);raw=JSON.parse(readFileSync(file,'utf8'));s.filename=file;}finally{db.close()}
 const root=mkdtempSync(join(tmpdir(),'payment-review-acceptance-')),app=createStudio({runtime:join(root,'runtime'),noSeed:true}),project=app.store.createProject('TEST ONLY · 支付清算隔离验收',p.path,'local',null,'eleven'),dir=join(root,'runtime','snapshots','payment-copy');mkdirSync(join(dir,'artifacts'),{recursive:true});
 try{cpSync(join(dirname(dirname(s.filename)),'source'),join(dir,'source'),{recursive:true});cpSync(join(dirname(s.filename),'source-map.json'),join(dir,'artifacts','source-map.json'));const snapshot=app.store.snapshot(project.id,join(dir,'artifacts','ontology-data.json'),raw,'acceptance_copy');await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port,base='/api/projects/'+project.id,rootIds=['primary:AGG-payment-PaymentOrder','primary:payment_PaymentOrderController_settle','primary:RULE-PAYMENT-SETTLE','primary:FLOW-payment_PaymentOrderController_settle','primary:MI-payment_PaymentOrderController_settle','primary:MM-AGG-payment-PaymentOrder'];return {root,app,project,snapshot,origin,base,rootIds,sourceSnapshot:s.id,close:async()=>{await app.close();rmSync(root,{recursive:true,force:true})}}}catch(e){app.store.close();rmSync(root,{recursive:true,force:true});throw e}
}
