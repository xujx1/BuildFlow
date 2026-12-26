// The event stream remains authoritative. A late sequence can change a
// transition's predecessor, so replay only the affected execution in order.
export function recordPath(row,p,occurred){
 // State updates repeat the same transition. Index each attempt only once.
 const key=p.stage+':'+p.attempt
 const seen=row.history.has(key)
 const prev=row.previousStep
 const explicit=p.fromStage!=null
 const fromStage=explicit?p.fromStage:prev?.stage,fromAttempt=explicit?p.fromAttempt:prev?.attempt
 const prior=row.history.get(fromStage+':'+fromAttempt)
 const backwards=fromStage>p.stage||fromStage===p.stage&&fromAttempt<p.attempt
 if(!seen&&backwards&&(explicit||prior?.state==='failed'||prior?.state==='superseded')){
  const changeCode=p.changeCode||(fromStage===p.stage?'retry':'return')
  const request=['revision','addition'].includes(changeCode)
  const reasonCode=request?changeCode:prior?.reasonCode
  const source=request||prior?.decision==='rejected'||reasonCode==='rejected'?'human':
   reasonCode==='review'&&prior?.reviewerPassed===false?'ai':'unknown'
  row.returns.push({occurred,fromStage,fromAttempt,stage:p.stage,attempt:p.attempt,changeCode,source,reasonCode,inferred:!explicit})
 }
 row.history.set(key,p)
 if(!seen)row.previousStep=p
}

function derive(rows,device,run){
 const sessions=new Set(),evidence=new Set(),nodes=new Map(),turns=new Map(),docs=new Map()
 const path={history:new Map(),returns:[]},relations=[],reviews=[],knowledge=[]
 const r={event_count:rows.length,missing:rows.at(-1).seq-rows.length}
 let version=1,lastTime=0,clockError=false
 for(const {seq,occurred,received,payload} of rows){
  const p=JSON.parse(payload),{kind,stage,attempt}=p
  const key=stage+':'+attempt
  if(p.tokens!=null)r.tokens=Math.max(r.tokens??0,p.tokens)
  if(kind==='trace')r.receipt=p.traceId
  if(kind==='evidence')evidence.add(stage)
  if(kind==='artifact')docs.set([key,p.doc,p.version].join(':'),{stage,attempt,seq,received,doc:p.doc,version:p.version,sync:p.sync,url:p.url})
  if(kind==='knowledge'||kind==='baseline')knowledge.push({kind,seq,occurred,product:p.product,summary:p.summary,url:p.url})
  if(kind==='assessment'&&['signoff','rescore'].includes(p.metric))
   reviews.push({seq,stage,attempt,metric:p.metric,score:p.score,passed:p.accepted,occurred})
  if(kind!=='stage')continue
  if(p.sessionId)sessions.add(p.sessionId)
  if(p.previousRun)r.previous_run=p.previousRun
  if(seq===1&&['running','waiting'].includes(p.state))r.origin=occurred
  r.started=Math.min(r.started??occurred,occurred)
  Object.assign(r,{stage,state:p.state,mode:p.mode,reason:p.reasonCode,category:p.category,product:p.product,occurred})
  if(occurred<lastTime)clockError=true
  lastTime=occurred
  const previous=path.previousStep,seen=path.history.has(key),before=path.returns.length
  recordPath(path,p,occurred)
  if(!seen&&(previous||p.fromStage!=null)){
   const edge=path.returns[before]
   if(edge||p.fromStage!=null||previous.stage<stage)relations.push({
    seq,occurred,stage,attempt,from_stage:p.fromStage??previous.stage,from_attempt:p.fromAttempt??previous.attempt,
    kind:edge?.changeCode??'forward',source:edge?.source??'unknown',
    reason:edge?.reasonCode,inferred:p.fromStage==null})
  }
  if(stage===1&&attempt>version){
   version=attempt
   for(const n of nodes.values())if(n.stage>1)n.state='stale'
  }
  const old=turns.get(key),v=old?.version??p.requirementVersion??version
  const started=old?.started??(p.state==='running'?occurred:null)
  const elapsed=p.elapsedMs??(started!=null&&occurred>=started&&!['waiting','running'].includes(p.state)?occurred-started:null)
  turns.set(key,{stage,attempt,seq,occurred,state:p.state,started,elapsed,version:v})
  if(v>=version&&!(nodes.get(stage)?.attempt>attempt))nodes.set(stage,{stage,attempt,seq,state:p.state})
  if(p.reviewerScore!=null||p.quality!=null)reviews.push({seq,stage,attempt,metric:'stage',quality:p.quality,
   score:p.reviewerScore,passed:p.reviewerPassed,rubric:p.rubricVersion,occurred})
 }
 r.session_count=sessions.size
 r.session=r.stage==null?null:sessions.size===1?[...sessions][0]:'legacy:'+device+':'+run
 r.evidence=[...evidence].join(',')||null
 for(const t of turns.values()){
  if(clockError||r.missing)t.elapsed=null
  // Existing receipts identify the enclosing execution, never a synthetic per-node trace.
  t.trace=r.session_count===1?r.receipt:null
 }
 return {r,nodes:[...nodes.values()],node_attempts:[...turns.values()],node_relations:relations,node_reviews:reviews,
  artifacts:[...docs.values()],project_knowledge:knowledge}
}

const projectionColumns={
 requirement_runs:'session event_count occurred state stage product started origin receipt session_count missing tokens previous_run evidence mode category reason',
 nodes:'stage attempt state seq',
 node_attempts:'stage attempt state started occurred elapsed trace seq version',
 node_relations:'seq stage attempt from_stage from_attempt kind source reason occurred inferred',
 node_reviews:'seq stage attempt score quality passed rubric metric occurred',
 artifacts:'stage attempt doc version sync url received seq',
 project_knowledge:'seq kind product summary url occurred'
}
export async function projectRun(db,owner,project,device,stored){
 const run=stored.slice(stored.indexOf(':')+1)
 const projectSQL='INSERT INTO projects(owner,project,updated) VALUES(?,?,?) ON CONFLICT(owner,project) DO UPDATE SET updated=max(updated,excluded.updated)'
 if(run==='@heartbeat')return db.prepare(projectSQL).bind(owner,project,Date.now()).run()
 const scope=[owner,project,device,run],stream=[owner,device,stored,project]
 const filter="owner=? AND device=? AND run=? AND json_extract(payload,'$.project')=?"
 const rows=(await db.prepare('SELECT seq,occurred,received,payload FROM events WHERE '+filter+' ORDER BY seq').bind(...stream).all()).results
 if(!rows.length)return
 const {r,...sets}=derive(rows,device,run)
 // Append-only input makes count an optimistic concurrency check, including
 // late arrivals. Every statement sees the same snapshot inside D1 batch.
 const guard='(SELECT count(*) FROM events WHERE '+filter+')=?'
 const stamp=[...stream,rows.length]
 const batch=[db.prepare(projectSQL).bind(owner,project,rows.at(-1).received)]
 const where='owner=? AND project=? AND device=? AND run=?'
 if(r.session){
  batch.push(db.prepare(`INSERT INTO requirements(owner,project,session,title)
   SELECT ?,?,?,(SELECT title FROM session_titles WHERE owner=? AND session=?
    AND NOT EXISTS(SELECT 1 FROM requirements WHERE owner=? AND session=? AND project<>?))
   WHERE ${guard} ON CONFLICT(owner,project,session) DO NOTHING`)
   .bind(owner,project,r.session,owner,r.session,owner,r.session,project,...stamp))
 }
 // A late revision can invalidate a current node without erasing its history.
 batch.push(db.prepare('DELETE FROM nodes WHERE '+where+
  ' AND stage NOT IN (SELECT value FROM json_each(?)) AND '+guard)
  .bind(...scope,JSON.stringify(sets.nodes.map(t=>t.stage)),...stamp))
 // Late arrivals can remove a previously inferred link.
 batch.push(db.prepare('DELETE FROM node_relations WHERE '+where+
  ' AND seq NOT IN (SELECT value FROM json_each(?)) AND '+guard)
  .bind(...scope,JSON.stringify(sets.node_relations.map(t=>t.seq)),...stamp))
 if(device!=='@project')sets.requirement_runs=[r]
 for(const [table,items] of Object.entries(sets)){
  if(!items.length)continue
  const cols=projectionColumns[table].split(' ')
  const values=cols.map(k=>"json_extract(value,'$."+k+"')").join(',')
  const update=cols.map(k=>k+'=excluded.'+k).join(',')
  const changed=cols.map(k=>table+'.'+k+' IS NOT excluded.'+k).join(' OR ')
  const sql=`INSERT INTO ${table}(owner,project,device,run,${cols.join(',')})
   SELECT ?,?,?,?,${values} FROM json_each(?) WHERE ${guard}
   ON CONFLICT DO UPDATE SET ${update} WHERE ${changed}`
  for(let i=0;i<items.length;i+=80)batch.push(db.prepare(sql).bind(...scope,JSON.stringify(items.slice(i,i+80)),...stamp))
 }
 batch.push(db.prepare(`DELETE FROM requirements WHERE owner=? AND project=? AND session=? AND NOT EXISTS
  (SELECT 1 FROM requirement_runs WHERE owner=? AND project=? AND session=?)`)
  .bind(owner,project,'legacy:'+device+':'+run,owner,project,'legacy:'+device+':'+run))
 await db.batch(batch)
}

// Online migration runs outside DDL. Compare durable stream counts, never
// timestamps or max(seq), since a gap may be filled after a more recent row.
export async function catchUp(db,owner){
 const pending=await db.prepare(`WITH streams AS (
  SELECT device,run AS stored,substr(run,instr(run,':')+1) AS rid,json_extract(payload,'$.project') AS project,count(*) AS n
  FROM events WHERE owner=? GROUP BY device,run,project)
  SELECT s.* FROM streams s LEFT JOIN requirement_runs r ON r.owner=? AND r.project=s.project AND r.device=s.device AND r.run=s.rid
  WHERE CASE WHEN s.rid='@heartbeat' THEN NOT EXISTS (SELECT 1 FROM projects WHERE owner=? AND project=s.project)
    WHEN s.device='@project' THEN s.n<>(SELECT count(*) FROM project_knowledge WHERE owner=? AND project=s.project AND device=s.device AND run=s.rid)
    ELSE r.event_count IS NOT s.n END LIMIT 3`).bind(owner,owner,owner,owner).all()
 for(const s of pending.results.slice(0,2))await projectRun(db,owner,s.project,s.device,s.stored)
 return pending.results.length<3
}

export const projectedSummary=`SELECT r.device,r.run,q.title sessionTitle,r.occurred,r.stage,r.state,r.started,r.origin,r.receipt,
 r.session_count sessionCount,r.missing,r.tokens,r.previous_run previousRun,r.evidence,r.product,
 CASE WHEN r.session_count=1 THEN r.session END sessionId,r.project,r.mode,r.category,r.reason reasonCode
 FROM requirement_runs r JOIN requirements q USING(owner,project,session)
 WHERE r.owner=? AND r.project=? AND r.stage IS NOT NULL`

export async function requirementPage(all,session,stage,offset){
 if(!session)return {requirements:await all(`SELECT q.session,q.title,count(*) runs,max(r.occurred) updated
  FROM requirements q JOIN requirement_runs r USING(owner,project,session)
  WHERE q.owner=? AND q.project=? GROUP BY q.session,q.title ORDER BY updated DESC,q.session LIMIT 100 OFFSET ?`,offset)}
 const args=[session]
 let where=' WHERE r.owner=? AND r.project=? AND r.session=?'
 if(stage!==null){where+=' AND t.stage=?';args.push(Number(stage))}
 const select=(table,order)=>all('SELECT t.project,t.device,t.run,'+projectionColumns[table].split(' ').map(k=>'t.'+k).join(',')+' FROM '+table+' t JOIN requirement_runs r USING(owner,project,device,run)'+where+
  ' ORDER BY r.occurred DESC,t.device,t.run,'+order+' LIMIT 100 OFFSET ?',...args,offset)
 const attempts=await select('node_attempts','t.stage,t.attempt')
 if(!attempts.length&&!(await all('SELECT 1 FROM requirements WHERE owner=? AND project=? AND session=?',session)).length)return null
 return {attempts,nodes:await select('nodes','t.stage'),reviews:await select('node_reviews','t.seq'),
  relations:await select('node_relations','t.seq'),artifacts:await select('artifacts','t.seq')}
}
