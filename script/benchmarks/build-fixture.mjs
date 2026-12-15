import {realpathSync,mkdtempSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,join,dirname,basename} from 'node:path';
import {createStudio} from '../../server/index.mjs';
import {validateModels} from '../../server/model-validation.mjs';

const repos=process.argv.slice(2).map(p=>realpathSync(p));
if(!repos.length)throw Error('请提供一个或多个 Java 工程目录');
const parent=resolve(import.meta.dirname,'../../.runtime/benchmarks');
mkdirSync(parent,{recursive:true});
const runtime=mkdtempSync(join(parent,'graphs-'));
console.log('Fixture:',runtime);
const app=createStudio({runtime,noSeed:true});
try {
  for(const source of repos){
    const path=mkdtempSync(join(runtime,'input-'));
    const before=app.codegraph.scan(source);
    for(const f of before.files){
      const dest=join(path,f.path);
      mkdirSync(dirname(dest),{recursive:true});
      copyFileSync(join(source,f.path),dest);
    }
    if(app.codegraph.scan(path).sourceDigest!==before.sourceDigest)throw Error('输入已变化');

    let p=app.store.createProject(basename(source),path,'local',null,'eleven');
    const job=app.store.createJob(p.id);
    app.runner.enqueue();
    await app.runner.pending;
    p=app.store.project(p.id);
    if(!p.active_snapshot)throw Error(app.store.job(job.id).error);
    const data=app.workbench.data(p);
    const validation=validateModels(data);
    if(!validation.valid)throw Error(JSON.stringify(validation.issues.slice(0,3)));
    const build=app.codegraph.start(p,{});
    await app.codegraph.pending;
    const b=app.codegraph.latest(p);
    if(!b)throw Error(app.store.job(build.id).error);
    const links=app.codegraph.candidates(p);
    console.log(JSON.stringify({name:p.name,project:p.id,snapshot:p.active_snapshot,code:b.graph_snapshot,
      files:b.metadata.files,nodes:b.metadata.nodes,edges:b.metadata.edges,ontology:data.counts,
      candidates:links.length,guards:data.nodes.filter(n=>n.extraction==='java-guard').length}));
  }
}finally{await app.close()}
