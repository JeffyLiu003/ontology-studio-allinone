// Project-scoped, local-only facade. Old routes remain valid.
export function studioApi({store,codegraph,runner,contextEngine}) {
  function status(p){
    const versions=new Map();
    for(const b of codegraph.builds(p)){
      const key=b.material_id+'/'+b.graph_snapshot;
      if(!versions.has(key))versions.set(key,{materialId:b.material_id,codeSnapshot:b.graph_snapshot,
        nodes:b.metadata.nodes,edges:b.metadata.edges,files:b.metadata.files});
    }
    const jobs=store.all('SELECT id,job_mode,status,progress,stage FROM jobs WHERE project_id=? ORDER BY rowid DESC LIMIT 8',p.id);
    return {projectId:p.id, snapshot:p.active_snapshot,versions:[...versions.values()],jobs,
      status:versions.size>1?'needs_selection':p.active_snapshot&&versions.size?'draft':p.active_snapshot||versions.size?'partial':'empty'};
  }
  function build(p){
    if(store.one("SELECT id FROM jobs WHERE project_id=? AND status IN ('running','queued')",p.id))
      throw Object.assign(Error('当前项目正在构建'),{status:409});
    const job=store.createJob(p.id);
    store.run('UPDATE jobs SET work_options=? WHERE id=?',JSON.stringify({dual:true}),job.id);
    runner.enqueue();
    return job;
  }
  function after(job){
    if(job.status!=='completed'||!job.work_options||!JSON.parse(job.work_options).dual)return;
    const p=store.project(job.project_id);
    if(!p||p.source_type==='documents')return;
    try{codegraph.start(p)}catch(e){store.event(job.id,'代码图谱未启动',e.message,100)}
  }
  function context(p,action,input){
    const {contextRef,...opts}=input;
    if(contextRef!==undefined){
      const ref=typeof contextRef==='string'&&store.one('SELECT metrics FROM context_traces WHERE project=? AND json_extract(metrics,\'$.id\')=?',p.id,contextRef);
      const prev=ref&&JSON.parse(ref.metrics);
      if(!prev?.snapshot||prev.status==='error'||!['expand','impact'].includes(action))throw Object.assign(Error('上下文引用无效或已过期'),{status:409});
      const fixed={snapshot:prev.snapshot,useCode:!!prev.codeSnapshot};
      for(const key of ['baseline','materialId','codeSnapshot'])if(prev[key])fixed[key]=prev[key];
      for(const key of ['baseline','materialId','codeSnapshot','snapshot','useCode']){
        if(key in opts&&opts[key]!==fixed[key])throw Object.assign(Error('上下文版本冲突'),{status:409});
      }
      Object.assign(opts,fixed);
    }
    const out=contextEngine.run(p,action,opts),m=out.packet.manifest;
    const status=m.status==='no_match'?'no_match':m.status==='budget_exceeded'?'needs_selection':
      !m.codeSnapshot||m.truncated||m.unmapped?.length||m.graphTruncated?'partial':'ready';
    return {...out,schemaVersion:'1.0',status,contextRef:out.trace.id};
  }
  return {status,build,after,context};
}
