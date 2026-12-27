import {projectRun,catchUp,recordPath,projectedSummary,requirementPage} from './projection.mjs'
const send=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}})
const error=status=>send({error:status},status)
const int=(x,min=0)=>Number.isSafeInteger(x)&&x>=min
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,55}$/.test(x)
const only=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.split(' ').includes(k))
export async function digest(key){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
const fingerprint=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x)
function assessment(p){
 const ok=extra=>only(p,'kind project stage attempt sessionId metric ref '+extra)&&p.sessionId&&fingerprint(p.ref)
 switch(p.metric){
  case 'signoff':return ok('score accepted')&&int(p.score)&&p.score<=100&&typeof p.accepted==='boolean'
  case 'rescore':return ok('score reason')&&int(p.score)&&p.score<=100&&['evidence','correction','regression','clarification'].includes(p.reason)
  case 'defect':return ok('sourceStage sourceAttempt points reason')&&int(p.sourceStage)&&p.sourceStage<=8&&int(p.sourceAttempt,1)&&int(p.points,1)&&p.points<=100&&['scope','design','implementation','coverage','release'].includes(p.reason)
  case 'resolved':return ok('')
  case 'case':return ok('requirement result')&&fingerprint(p.requirement)&&['planned','passed','failed','skipped'].includes(p.result)
 }
 return false
}
const knowledgeFields=p=>
  ['b','c'].includes(p.product)&&typeof p.summary==='string'&&p.summary.trim().length>=10&&p.summary.length<=480&&
  !/[\x00-\x1f\x7f<>\x60/\\@]|https?:|bearer |(?:sk|pk)-lf-|gh[pousr]_|token\s*[=:]|secret[_ ]?key|password|[A-Za-z0-9_-]{32}/i.test(p.summary)&&
  typeof p.url==='string'&&/^https:\/\/my\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(p.url)
function valid(e,project){
 if(!only(e,'run seq occurred payload skill sessionTitle')||e.skill!=='buildflow'||!int(e.seq,1)||!int(e.occurred,1)||e.occurred>Date.now()+300000)return false
 const p=e.payload
 if(!p||!id(p.project)||p.project!==project)return false
 if(p.kind==='trace')return only(p,'kind project sessionId traceId')&&
  typeof e.run==='string'&&/^[a-f0-9]{32}$/.test(e.run)&&typeof p.sessionId==='string'&&/^bf-[a-f0-9]{32}$/.test(p.sessionId)&&
  typeof p.traceId==='string'&&/^[a-f0-9]{32}$/.test(p.traceId)
 if(p.kind==='baseline')return e.run==='@baseline-'+p.product&&only(p,'project kind product summary url')&&knowledgeFields(p)
 if(p.kind==='heartbeat')return e.run==='@heartbeat'&&only(p,'project kind')
 if(!id(e.run)||!int(p.stage)||p.stage>8||!int(p.attempt,1))return false
 if(p.sessionId!==undefined&&(typeof p.sessionId!=='string'||!/^bf-[0-9a-f]{32}$/.test(p.sessionId)))return false
 if(p.kind==='assessment')return assessment(p)
 if(p.kind==='usage')return only(p,'kind project stage attempt tokens sessionId inputTokens outputTokens costMicros usageSource estimateMicros rateSource')&&int(p.tokens)&&
  (p.usageSource===undefined||['host','turn'].includes(p.usageSource)&&int(p.inputTokens)&&int(p.outputTokens))&&
  ((p.estimateMicros===undefined&&p.rateSource===undefined)||(int(p.estimateMicros)&&p.costMicros===undefined&&p.usageSource&&['contract','provider'].includes(p.rateSource)))&&
  (p.costMicros===undefined||int(p.costMicros))&&((p.inputTokens===undefined&&p.outputTokens===undefined)||
   (int(p.inputTokens)&&int(p.outputTokens)&&p.inputTokens+p.outputTokens<=p.tokens))
 if(p.kind==='evidence')return only(p,'kind project stage attempt source revision committed')&&
  p.source===['setup','requirements','prototype','design','cases','implementation','validation','deployment','archive'][p.stage]&&
  typeof p.revision==='string'&&/^[a-f0-9]{40}$/.test(p.revision)&&int(p.committed,1)&&p.committed<=Date.now()+300000
 if(p.kind==='knowledge')return only(p,'kind project stage attempt product summary url')&&p.stage===8&&
  knowledgeFields(p)
 if(p.kind==='artifact')return only(p,'kind project stage attempt doc version sync url')&&
  ['prd','prototype','design','report','test','release','review','spec','code','notes'].includes(p.doc)&&int(p.version,1)&&
  (p.sync==='verified'?typeof p.url==='string'&&/^https:\/\/[a-z0-9-]+\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(p.url):
  ['pending','failed'].includes(p.sync)&&p.url===undefined)
 return p.kind==='stage'&&only(p,'kind project stage attempt mode state tokens reasonCode previousRun category revision quality checks elapsedMs sessionId product skillVersion promptVersion rubricVersion rootVersion weights threshold reviewerScore reviewerPassed reviewerChecks fromStage fromAttempt changeCode decision requirementVersion releaseVersion releaseUrl buildDigest packageDigest criteria resourceSource skipReason')&&
  (p.resourceSource===undefined||['langfuse','cache','local'].includes(p.resourceSource))&&
  (p.criteria===undefined||(p.weights&&p.resourceSource&&Array.isArray(p.criteria)&&p.criteria.length===4&&new Set(p.criteria).size===4&&
    p.criteria.every(x=>typeof x==='string'&&/^[\p{L}\p{N}_ ·，、（）()＋+#-]{1,48}$/u.test(x)&&
      !/(?:sk|pk)-|gh[pousr]_|github[_-]pat|password|secret|bearer|[a-z0-9_-]{32}/i.test(x))))&&
  (p.skipReason===undefined||p.stage===7&&p.state==='skipped'&&['local','deferred','declined'].includes(p.skipReason))&&
  (p.packageDigest===undefined||p.stage===6&&p.state==='done'&&typeof p.packageDigest==='string'&&/^[a-f0-9]{64}$/.test(p.packageDigest))&&
  ((p.releaseUrl===undefined&&p.buildDigest===undefined)||(p.stage===7&&p.state==='done'&&p.decision==='authorized'&&p.releaseVersion&&
    typeof p.buildDigest==='string'&&/^[a-f0-9]{64}$/.test(p.buildDigest)&&typeof p.releaseUrl==='string'&&
    /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site$/.test(p.releaseUrl)))&&
  (p.requirementVersion===undefined||int(p.requirementVersion,1))&&
  (p.releaseVersion===undefined||p.stage===7&&int(p.releaseVersion,1))&&
  (p.decision===undefined||([1,2].includes(p.stage)&&((p.decision==='accepted'&&p.state==='done')||(p.decision==='rejected'&&p.reasonCode==='rejected')))||p.stage===7&&p.decision==='authorized')&&
  ((p.fromStage===undefined&&p.fromAttempt===undefined&&p.changeCode===undefined)||(int(p.fromStage)&&p.fromStage<=8&&int(p.fromAttempt,1)&&['retry','return','repeat','revision','addition'].includes(p.changeCode)))&&
  (p.reviewerChecks===undefined||(int(p.reviewerChecks)&&p.reviewerChecks<=15&&p.reviewerPassed===(p.reviewerChecks===15)))&&
  ((p.reviewerScore===undefined&&p.reviewerPassed===undefined)||(int(p.reviewerScore)&&p.reviewerScore<=100&&typeof p.reviewerPassed==='boolean'&&p.reviewerPassed===(p.reviewerScore===100)))&&
  (p.product===undefined||['b','c'].includes(p.product))&&
  ['skillVersion','promptVersion','rubricVersion','rootVersion'].every(k=>p[k]===undefined||int(p[k]))&&
  ((p.weights===undefined&&p.threshold===undefined)||(p.product&&int(p.rubricVersion)&&int(p.checks)&&
    Array.isArray(p.weights)&&p.weights.length===4&&p.weights.every(w=>int(w,1)&&w<=97)&&
    p.weights.reduce((a,b)=>a+b,0)===100&&int(p.threshold,1)&&p.threshold<=100))&&
  (p.quality===undefined||int(p.quality)&&p.quality<=100)&&
  (p.checks===undefined||int(p.checks)&&p.checks<=15&&int(p.quality))&&
  (p.elapsedMs===undefined||int(p.elapsedMs))&&
  ['quick','standard','professional'].includes(p.mode)&&['running','waiting','failed','done','skipped','completed','superseded'].includes(p.state)&&(p.state!=='superseded'||p.reasonCode==='revision')&&
  (p.category===undefined||['site','dashboard','tool','prototype','game','miniapp','app','service'].includes(p.category))&&
  (p.tokens===undefined||int(p.tokens))&&(p.previousRun===undefined||id(p.previousRun)&&p.previousRun!==e.run)&&
  (p.revision===undefined||typeof p.revision==='string'&&/^[a-f0-9]{7,40}$/.test(p.revision))&&
  (p.reasonCode===undefined||['approval','requirements','prototype','test','build','timeout','deployment','interrupted','review','dependency','rejected','revision'].includes(p.reasonCode))
}
// Independent grants allow one project to be added or revoked without reading
// or replacing the existing (secret) BF_DEVICES map.
function deviceGrants(env){
 const grants=JSON.parse(env.BF_DEVICES||'{}')
 for(const key of Object.keys(env)){
  if(!/^BF_DEVICE_[0-9a-f]{64}$/.test(key))continue
  const hash=key.slice('BF_DEVICE_'.length)
  if(Object.hasOwn(grants,hash))continue
  try{
   const d=JSON.parse(env[key])
   if(id(d?.project)&&id(d.device)&&typeof d.owner==='string'&&d.owner&&d.skill==='buildflow')grants[hash]=d
  }catch{} // Malformed grants authorize nobody.
 }
 return grants
}
async function write(req,env){
 let auth
 if(env.BF_PRIVATE_SITE_HOST){
  // The owner-only Sites gateway has authenticated the request and consumed
  // the workspace bearer. Never use body fields to establish user identity.
  const url=new URL(req.url)
  if(url.protocol!=='https:'||url.host!==env.BF_PRIVATE_SITE_HOST||!url.hostname.endsWith('.chatgpt.site'))return error(401)
  if(req.headers.has('origin')&&req.headers.get('origin')!==url.origin)return error(403)
  const device=req.headers.get('x-buildflow-device')||'Codex-Mac'
  if(!id(device))return error(400)
  auth={owner:'primary',device}
 }else{
  // Local adapters and earlier installations do not have private Sites ingress.
  const key=req.headers.get('x-buildflow-key')
  if(!key||key.length<32||key.length>150)return error(401)
  auth=deviceGrants(env)[await digest(key)]
  if(!auth||!id(auth.device)||!auth.owner||auth.skill!=='buildflow'||!id(auth.project))return error(401)
 }
 if(!req.headers.get('content-type')?.startsWith('application/json'))return error(415)
 if(+req.headers.get('content-length')>4096)return error(413)
 let e
 try{const body=await req.text();if(body.length>4096)return error(413);e=JSON.parse(body)}catch{return error(400)}
 if(env.BF_PRIVATE_SITE_HOST)auth.project=e?.payload?.project
 if(!valid(e,auth.project))return error(400)
 if(e.sessionTitle!==undefined && (e.payload.kind!=='stage'||!e.payload.sessionId||
    typeof e.sessionTitle!=='string'||!e.sessionTitle.trim()||[...e.sessionTitle].length>160||
    /[\x00-\x1f\x7f<>\/\\@]|https?:|bearer |(?:sk|pk)-|gh[pousr]_|github[_-]pat|token\s*[=:]|secret[_ ]?key|password|[A-Za-z0-9_-]{32}/i.test(e.sessionTitle)))return error(400)
 if(e.payload.kind==='trace'&&e.payload.traceId!==await executionTrace(e.payload.sessionId,auth.project,e.run))return error(400)
 // ':' cannot occur in a wire run ID. Continue existing unprefixed runs in place.
 const legacy=await env.DB.prepare("SELECT 1 FROM events WHERE owner=? AND device=? AND run=? AND json_extract(payload,'$.project')=? LIMIT 1")
  .bind(auth.owner,auth.device,e.run,auth.project).first()
 const storageDevice=e.payload.kind==='baseline'?'@project':auth.device
 const pk=[auth.owner,storageDevice,legacy?e.run:auth.project+':'+e.run,e.seq]
 if(e.payload.kind==='assessment'){
  const p=e.payload
  const exists=async(stage,attempt)=>env.DB.prepare(`SELECT json_extract(payload,'$.reviewerScore') AS score FROM events WHERE owner=? AND device=? AND run=? AND seq<?
   AND json_extract(payload,'$.project')=? AND json_extract(payload,'$.sessionId')=? AND json_extract(payload,'$.kind')='stage'
   AND json_extract(payload,'$.stage')=? AND json_extract(payload,'$.attempt')=? ORDER BY seq DESC LIMIT 1`).bind(...pk,p.project,p.sessionId,stage,attempt).first()
  if(p.metric==='signoff'){
   const prior=await env.DB.prepare(`SELECT payload FROM events WHERE owner=? AND device=? AND run=? AND seq<?
    AND json_extract(payload,'$.sessionId')=? AND (json_extract(payload,'$.kind')='stage' OR
    json_extract(payload,'$.metric')='signoff') ORDER BY seq`).bind(...pk,p.sessionId).all()
   let rejected=false,repaired=false,verified=false
   for(const row of prior.results){
    const item=JSON.parse(row.payload)
    if(item.state==='completed')return error(409)
    if(item.metric==='signoff'){
     if(!item.accepted){rejected=true;repaired=false;verified=false}
    }else if(item.stage<=5){
     repaired=item.stage===5&&item.state==='done'
     verified=false
    }else if(item.stage===6)verified=repaired&&item.state==='done'
   }
   if(p.accepted&&rejected&&!verified)return error(409)
  }
  const target=await exists(p.stage,p.attempt)
  if(!target||p.metric==='rescore'&&target.score==null||p.metric==='defect'&&!await exists(p.sourceStage,p.sourceAttempt))return error(409)
  const last=await env.DB.prepare(`SELECT payload FROM events WHERE owner=? AND device=? AND run=? AND seq<?
   AND json_extract(payload,'$.kind')='assessment' AND json_extract(payload,'$.ref')=? ORDER BY seq DESC LIMIT 1`).bind(...pk,p.ref).first()
  const prior=last&&JSON.parse(last.payload)
  if(p.metric==='resolved'?prior?.metric!=='defect':prior&&(p.metric!=='case'||prior.metric!=='case'||prior.requirement!==p.requirement))return error(409)
 }
 if(e.payload.kind==='knowledge'){
  const p=e.payload
  const archive=await env.DB.prepare(`SELECT count(DISTINCT json_extract(payload,'$.kind')) n FROM events
   WHERE owner=? AND device=? AND run=? AND seq<? AND json_extract(payload,'$.project')=?
   AND json_extract(payload,'$.stage')=8 AND json_extract(payload,'$.attempt')=? AND (
    (json_extract(payload,'$.kind')='stage' AND json_extract(payload,'$.state')='completed' AND json_extract(payload,'$.product')=?) OR
    (json_extract(payload,'$.kind')='artifact' AND json_extract(payload,'$.doc')='review' AND json_extract(payload,'$.sync')='verified' AND json_extract(payload,'$.url')=?))`
  ).bind(...pk,p.project,p.attempt,p.product,p.url).first()
  if(archive?.n!==2)return error(409)
 }
 const encoded=JSON.stringify(e.payload,Object.keys(e.payload).sort())
 // Check the run's decision in the same write, even for legacy events without a session ID.
 const closing=e.payload.kind==='stage'&&e.payload.stage===8&&e.payload.state==='completed'
 const values=closing?`SELECT ?,?,?,?,?,?,? WHERE COALESCE((
   SELECT json_extract(payload,'$.accepted') FROM events
   WHERE owner=? AND device=? AND run=? AND seq<? AND json_extract(payload,'$.project')=?
   AND json_extract(payload,'$.metric')='signoff' ORDER BY seq DESC LIMIT 1
 ),1)=1`:'VALUES(?,?,?,?,?,?,?)'
 const insert=env.DB.prepare(`INSERT INTO events (owner,device,run,seq,occurred,received,payload) ${values}
  ON CONFLICT(owner,device,run,seq) DO NOTHING`).bind(...pk,e.occurred,Date.now(),encoded,...(closing?[...pk,auth.project]:[]))
 const writes=[insert]
 if(e.sessionTitle){
  // Persist scoped and rollback-compatible titles with the accepted event.
  // A conflicting replay must not rename either record.
  const matches='EXISTS (SELECT 1 FROM events WHERE owner=? AND device=? AND run=? AND seq=? AND occurred=? AND payload=?)'
  const same=[...pk,e.occurred,encoded],title=e.sessionTitle.trim()
  writes.push(env.DB.prepare(`INSERT INTO session_titles(owner,session,title) SELECT ?,?,? WHERE ${matches}
   ON CONFLICT(owner,session) DO UPDATE SET title=excluded.title`).bind(auth.owner,e.payload.sessionId,title,...same))
  writes.push(env.DB.prepare(`INSERT INTO requirements(owner,project,session,title) SELECT ?,?,?,? WHERE ${matches}
   ON CONFLICT(owner,project,session) DO UPDATE SET title=excluded.title`).bind(auth.owner,auth.project,e.payload.sessionId,title,...same))
 }
 const result=writes.length===1?await insert.run():(await env.DB.batch(writes))[0]
 if(!result.meta.changes){
  const prev=await env.DB.prepare('SELECT occurred,payload FROM events WHERE owner=? AND device=? AND run=? AND seq=?').bind(...pk).first()
  if(!prev||prev.occurred!==e.occurred||prev.payload!==encoded)return error(409)
 }
 await projectRun(env.DB,auth.owner,auth.project,storageDevice,pk[2])
 return result.meta.changes?send({accepted:true},201):send({accepted:true,duplicate:true})
}
const summary=`WITH raw AS MATERIALIZED (
 SELECT owner,device,substr(run,instr(run,':')+1) run,seq,occurred,payload,json_extract(payload,'$.attempt') attempt,json_extract(payload,'$.kind') kind,
 json_extract(payload,'$.stage') stage,json_extract(payload,'$.state') state
 FROM events WHERE owner=? AND json_extract(payload,'$.project')=? AND device!='@project' AND substr(run,instr(run,':')+1)!='@heartbeat'
), aggregate_runs AS (
 SELECT device,run,max(seq)-count(*) missing,
 min(CASE WHEN kind='stage' THEN occurred END) started,
 max(CASE WHEN seq=1 AND kind='stage' AND state IN ('running','waiting') THEN occurred END) origin,
 max(CASE WHEN kind='trace' THEN json_extract(payload,'$.traceId') END) receipt,
 count(DISTINCT CASE WHEN kind='stage' THEN json_extract(payload,'$.sessionId') END) sessionCount,
 max(CASE WHEN kind='stage' THEN seq END) lastseq,
 max(json_extract(payload,'$.tokens')) tokens,
 group_concat(DISTINCT CASE WHEN kind='evidence' THEN stage END) evidence,
 max(json_extract(payload,'$.previousRun')) previousRun
 FROM raw GROUP BY device,run
)
SELECT r.device,r.run,(SELECT title FROM session_titles WHERE owner=r.owner AND session=json_extract(r.payload,'$.sessionId')) sessionTitle,r.occurred,r.stage,r.state,a.started,a.origin,a.receipt,a.sessionCount,a.missing,a.tokens,a.previousRun,a.evidence,
 json_extract(r.payload,'$.product') product,json_extract(r.payload,'$.sessionId') sessionId,json_extract(r.payload,'$.project') project,json_extract(r.payload,'$.mode') mode,
 json_extract(r.payload,'$.category') category,json_extract(r.payload,'$.reasonCode') reasonCode
 FROM raw r JOIN aggregate_runs a USING(device,run) WHERE r.seq=a.lastseq`
async function executionTrace(session,project,run){
 return (await digest([session,project,run].join(':'))).slice(0,32)
}
function destination(env,owner,project){
 try{
  const id=JSON.parse(env.BF_LANGFUSE_PROJECTS||'{}')?.[owner]?.[project]
  if(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id))return 'https://jp.cloud.langfuse.com/project/'+id
 }catch{}
 return null
}
async function present({origin,receipt,sessionCount,...r},base,clock){
 const active=['running','waiting'].includes(r.state)
 const end=active?clock:r.occurred
 const elapsedMs=!r.clockError&&origin!=null&&!r.missing&&origin===r.started&&r.occurred>=origin&&end>=r.occurred?end-origin:null
 const traceId=r.sessionId&&sessionCount===1?await executionTrace(r.sessionId,r.project,r.run):null
 const linked=base&&traceId&&receipt===traceId
 return {...r,steps:Object.fromEntries(Object.entries(r.stageStats).map(([i,p])=>[i,p.state])),evidence:r.evidence?r.evidence.split(',').map(Number):[],
   elapsedMs,asOf:end,traceId,traceUrl:linked?base+'/traces/'+traceId:null,sessionUrl:linked?base+'/sessions/'+r.sessionId:null}
}
async function read(url,env,owner){
 const db=env.DB
 const params=url.searchParams
 const names=new Set(Object.values(env.BF_PRIVATE_SITE_HOST?{}:deviceGrants(env)).filter(d=>d.owner===owner&&d.skill==='buildflow').map(d=>d.project))
 const ready=await catchUp(db,owner).catch(()=>false)
 const seen=await db.prepare(ready?"SELECT project FROM projects WHERE owner=?":"SELECT DISTINCT json_extract(payload,'$.project') project FROM events WHERE owner=?").bind(owner).all()
 for(const d of seen.results)if(id(d.project))names.add(d.project)
 if(url.pathname==='/v1/projects')return send({projects:[...names].sort()})
 if(!params.has('project')&&names.size>1)return error(400)
 const project=params.get('project')??[...names][0]??''
 if(params.has('project')&&(!id(project)||!names.has(project)))return error(404)
 const all=async(sql,...args)=>(await db.prepare(sql).bind(owner,project,...args).all()).results
 const reqMatch=url.pathname.match(/^\/v1\/requirements(?:\/([a-zA-Z0-9_:-]{1,128}))?$/)
 if(reqMatch){
  if(!ready)return send({pending:true},202)
  const stage=params.get('stage'),offset=Number(params.get('cursor')||0)
  if(!int(offset)||stage!==null&&!/^[0-8]$/.test(stage))return error(400)
  const page=await requirementPage(all,reqMatch[1],stage,offset)
  return page?send(page):error(404)
 }
 if(url.pathname==='/v1/materials'){
  const base=owner==='primary'&&project==='BuildFlow'?JSON.parse(env.BF_DOCS||'[]').map(d=>({...d,project})):[]
  if(ready){
   const docs=await all('SELECT device,run,stage,attempt,doc,version,sync,url FROM artifacts WHERE owner=? AND project=? ORDER BY received DESC LIMIT 500')
   return send([...base,...docs.map(({url,...d})=>({kind:'artifact',project,...d,...url?{url}:{}}))])
  }
  const results=await all(`SELECT device,substr(run,instr(run,':')+1) run,payload FROM (
    SELECT *,row_number() OVER (PARTITION BY device,run,json_extract(payload,'$.stage'),json_extract(payload,'$.attempt'),
     json_extract(payload,'$.doc'),json_extract(payload,'$.version') ORDER BY seq DESC) AS rank
    FROM events WHERE owner=? AND json_extract(payload,'$.project')=? AND json_extract(payload,'$.kind')='artifact'
   ) WHERE rank=1 ORDER BY received DESC LIMIT 500`)
  return send([...base,...results.map(({device,run,payload})=>({...JSON.parse(payload),device,run}))])
 }
 if(url.pathname==='/v1/knowledge'){
  const q=(params.get('q')||'').trim().toLowerCase()
  const product=params.get('product')||''
  const start=Number(params.get('cursor')||0)
  if(!int(start)||q.length>100||!['','b','c'].includes(product))return error(400)
  const entries=await all(ready?`SELECT kind,seq version,run,device,occurred,summary,product,url
   FROM project_knowledge WHERE owner=? AND project=? AND (?='' OR product=?) AND instr(lower(summary),?)>0
   ORDER BY occurred DESC,device,run LIMIT 101 OFFSET ?`:`SELECT json_extract(payload,'$.kind') kind,seq version,substr(run,instr(run,':')+1) run,device,occurred,json_extract(payload,'$.summary') summary,
   json_extract(payload,'$.product') product,json_extract(payload,'$.url') url
   FROM events WHERE owner=? AND json_extract(payload,'$.project')=?
   AND json_extract(payload,'$.kind') IN ('knowledge','baseline') AND (?='' OR json_extract(payload,'$.product')=?)
   AND instr(lower(json_extract(payload,'$.summary')),?)>0
   ORDER BY occurred DESC,device,run LIMIT 101 OFFSET ?`,product,product,q,start)
  return send({entries:entries.slice(0,100),next:entries.length>100?start+100:null})
 }
 if(url.pathname==='/v1/devices'){
  const ds=await all("SELECT device,max(received) received,max(CASE WHEN substr(run,instr(run,':')+1)='@heartbeat' THEN min(received,occurred) END) heartbeat FROM events WHERE device!='@project' AND owner=? AND json_extract(payload,'$.project')=? GROUP BY device")
  return send({devices:ds.map(d=>({...d,online:d.heartbeat!=null&&Date.now()-d.heartbeat<90000}))})
 }
 const match=/^\/v1\/runs\/([\w-]+)\/([\w-]+)$/.exec(url.pathname)
 const cursor=Number(params.get('cursor')||0)
 if(!int(cursor))return error(400)
 if(match){
  const rows=await all("SELECT seq,occurred,received,payload FROM events WHERE owner=? AND json_extract(payload,'$.project')=? AND device=? AND substr(run,instr(run,':')+1)=? AND seq>? ORDER BY seq LIMIT 401",match[1],match[2],cursor)
  if(!rows.length&&!cursor)return error(404)
  return send({events:rows.slice(0,400).map(r=>({...r,payload:JSON.parse(r.payload)})),next:rows.length>400?rows[399].seq:null})
 }
 if(url.pathname!=='/v1/runs')return error(404)
 let sql='SELECT * FROM ('+(ready?projectedSummary:summary)+') WHERE 1=1',args=[]
 if(params.has('sessionId')&&!/^bf-[a-f0-9]{32}$/.test(params.get('sessionId')))return error(400)
 for(const key of ['device','project','state','sessionId','product'])if(params.has(key)){sql+=' AND '+key+'=?';args.push(params.get(key))}
 for(const [key,op] of [['from','>='],['to','<']])if(params.has(key)){
  if(!int(+params.get(key)))return error(400)
  sql+=' AND occurred'+op+'?';args.push(+params.get(key))
 }
 const limit=Math.min(Number(params.get('limit')||30),200)
 if(!int(limit,1))return error(400)
 const rows=await all(sql+' ORDER BY occurred DESC,device,run LIMIT ? OFFSET ?',...args,limit+1,cursor)
 // Fetch attempts only for visible runs. Limit binds per batch for D1.
 const byRun=new Map(rows.map(row=>[row.device+':'+row.run,row]))
 for(const row of rows)Object.assign(row,{stageStats:{},signals:[],returns:[],timeline:[],history:new Map(),requirementVersion:1})
 for(let offset=0;offset<rows.length;offset+=30){
  const batch=rows.slice(offset,offset+30)
  const marks=batch.map(()=>'(?,?,?)').join(',')
  if(ready){
   const edges=await all(`WITH scope(owner,project) AS (VALUES (?,?)), page(device,run) AS (VALUES ${batch.map(()=>'(?,?)').join(',')})
    SELECT device,run,stage,attempt,from_stage fromStage,from_attempt fromAttempt,occurred,kind changeCode,source,reason reasonCode,inferred
    FROM node_relations JOIN page USING(device,run) JOIN scope USING(owner,project) WHERE kind!='forward' ORDER BY seq`,
    ...batch.flatMap(t=>[t.device,t.run]))
   for(const {device,run,inferred,reasonCode,...edge} of edges)
    byRun.get(device+':'+run).returns.push({...edge,inferred:Boolean(inferred),...reasonCode?{reasonCode}:{}})
  }
  const phases=await all(`WITH scope(owner,project) AS (VALUES (?,?)), page(device,legacy,scoped) AS (VALUES ${marks})
    SELECT e.device,p.legacy AS run,e.seq,e.occurred,e.payload FROM scope s CROSS JOIN page p CROSS JOIN events e
    WHERE e.owner=s.owner AND e.device=p.device AND e.run IN (p.legacy,p.scoped)
     AND json_extract(e.payload,'$.project')=s.project AND json_extract(e.payload,'$.kind') IN ('stage','assessment','usage')
    ORDER BY e.seq`,...batch.flatMap(t=>[t.device,t.run,project+':'+t.run]))
  for(const e of phases){
   const row=byRun.get(e.device+':'+e.run),stages=row.stageStats,p=JSON.parse(e.payload),old=stages[p.stage]
   if(p.kind!=='stage'){
    if(p.sessionId===row.sessionId)row.signals.push({...p,seq:e.seq,occurred:e.occurred,
     requirementVersion:row.attemptVersions?.[p.stage+':'+p.attempt]??row.requirementVersion})
    continue
   }
   if(!ready)recordPath(row,p,e.occurred)
   row.timeline.push({stage:p.stage,attempt:p.attempt,state:p.state,occurred:e.occurred})
   if(row.lastTime>e.occurred)row.clockError=true
   row.lastTime=e.occurred
   if(p.stage===1&&p.attempt>row.requirementVersion){
    row.requirementVersion=p.attempt
    for(const step of Object.values(stages))if(step.stage>1)step.state='stale'
   }
   row.attemptVersions??={}
   const version=row.attemptVersions[p.stage+':'+p.attempt]??=p.requirementVersion??row.requirementVersion
   p.requirementVersion=version
   if(version<row.requirementVersion||old?.attempt>p.attempt)continue
   if(p.stage===7||p.quality!=null||p.reviewerScore!=null||p.decision)
    row.signals.push({...p,seq:e.seq,occurred:e.occurred})
   const started=old?.attempt===p.attempt?old.started:null
   stages[p.stage]={...p,occurred:e.occurred,started:started??(p.state==='running'?e.occurred:null)}
  }
 }
 for(const row of rows){
  delete row.history
  delete row.previousStep
  delete row.attemptVersions
  delete row.lastTime
  if(row.clockError||row.missing)for(const stage of Object.values(row.stageStats)){stage.started=null;delete stage.elapsedMs}
 }
 const base=destination(env,owner,project),clock=Date.now()
 return send({runs:await Promise.all(rows.slice(0,limit).map(r=>present(r,base,clock))),next:rows.length>limit?cursor+limit:null})
}
export async function api(req,env,owner){
 const url=new URL(req.url)
 try{
  if(url.pathname==='/v1/events')return req.method==='POST'?await write(req,env):error(405)
  if(url.pathname==='/mcp')return await boardRpc(req,env.DB,owner)
  if(!owner)return error(401)
  if(req.method!=='GET')return error(405)
  return await read(url,env,owner)
 }catch{return error(503)}
}

const dashboardTool={
 name:'buildflow_dashboard',description:'Read-only request history grouped by project and session. Filter by last activity in UTC+8. Includes run counts, the latest 30 returns, inferred links and target Skill versions. 读取本人 BuildFlow 近期需求，用于 Codex 复盘。按项目和会话归并，按北京时间最近活动日筛选。每条返回完整执行数及最近 30 次重开关系，含推断标记和目标技能版本。仅限读取。',
 annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
 inputSchema:{type:'object',additionalProperties:false,properties:{
  project:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,55}$'},
  recent:{type:'integer',enum:[7,14,30],default:14},page:{type:'integer',minimum:1,maximum:1000000,default:1},
  pageSize:{type:'integer',minimum:1,maximum:50,default:20}
 }}
}
async function boardRpc(req,db,owner){
 if(req.method!=='POST')return error(405)
 const rpc=await req.json().catch(()=>null)
 const reply=data=>send({jsonrpc:'2.0',id:rpc?.id??null,...data})
 const invalid=(code,message)=>reply({error:{code,message}})
 if(!rpc||rpc.jsonrpc!=='2.0'||typeof rpc.method!=='string')return invalid(-32600,'Invalid request')
 // Sites can provision the static tool schema before attaching a user.
 // Require a verified identity for every operation outside discovery.
 if(!owner&&!['server/discover','initialize','notifications/initialized','tools/list'].includes(rpc.method))return error(401)
 const capabilities={tools:{}}
 switch(rpc.method){
  case 'server/discover':return reply({result:{supportedVersions:['2026-07-28'],capabilities}})
  case 'initialize':return reply({result:{protocolVersion:'2026-07-28',serverInfo:{name:'BuildFlow',version:'1'},capabilities}})
  case 'notifications/initialized':return new Response(null,{status:202})
  case 'tools/list':return reply({result:{tools:[dashboardTool]}})
  case 'tools/call':break
  default:return invalid(-32601,'Method not found')
 }
 const options=rpc.params?.arguments??{}
 const {project,recent=14,page=1,pageSize=20}=options
 if(rpc.params?.name!==dashboardTool.name||!only(options,'project recent page pageSize')||
   project!==undefined&&!id(project)||![7,14,30].includes(recent)||!int(page,1)||page>1000000||!int(pageSize,1)||pageSize>50)
  return invalid(-32602,'Invalid parameters')
 if(!db)return invalid(-32603,'Storage unavailable')
 try{
  const data=await boardData(db,owner,project,recent,page,pageSize)
  if(data.pending)return reply({result:{isError:true,content:[{type:'text',text:'Sync in progress. Refresh the dashboard and retry. 需求仍在同步，请刷新看板后重试。'}]}})
  return reply({result:{content:[{type:'text',text:JSON.stringify(data)}]}})
 }catch{return reply({result:{isError:true,content:[{type:'text',text:'Requests are temporarily unavailable. Retry later. 暂时无法读取需求，请稍后重试。'}]}})}
}

// Snapshot the read model in a single SELECT. Retain all attempts for each recently active demand.
async function boardData(db,owner,project,recent,page,pageSize){
 const day=86400000,offset=8*3600000,end=(Math.floor((Date.now()+offset)/day)+1)*day-offset
 const {results}=await db.prepare(`WITH streams AS (
  SELECT device,substr(run,instr(run,':')+1) rid,json_extract(payload,'$.project') project,count(*) n
  FROM events WHERE owner=? AND device<>'@project' ${project?"AND json_extract(payload,'$.project')=?":''}
  GROUP BY device,run,project
 ), pending AS (
  SELECT 1 FROM streams s LEFT JOIN requirement_runs r ON r.owner=? AND r.project=s.project AND r.device=s.device AND r.run=s.rid
  WHERE s.rid<>'@heartbeat' AND r.event_count IS NOT s.n LIMIT 1
 ), ranked AS (
  SELECT project,session,stage,state,occurred,count(*) OVER w AS executions,
   row_number() OVER (PARTITION BY project,session ORDER BY occurred DESC,device,run) AS pos
  FROM requirement_runs WHERE owner=? AND stage IS NOT NULL AND session IS NOT NULL ${project?'AND project=?':''}
  WINDOW w AS (PARTITION BY project,session)
 ), recent AS (
  SELECT * FROM ranked WHERE pos=1 AND occurred>=? AND occurred<?
 ), chosen AS (
  SELECT * FROM recent ORDER BY occurred DESC,project,session LIMIT ? OFFSET ?
 ), edges AS (
  SELECT c.project,c.session,n.stage,n.from_stage,n.occurred,n.kind,n.reason,n.inferred,
   json_extract(e.payload,'$.skillVersion') AS version,
   count(*) OVER (PARTITION BY c.project,c.session) AS changes,
   row_number() OVER (PARTITION BY c.project,c.session ORDER BY n.occurred DESC,n.device,n.run,n.seq DESC) AS position
  FROM chosen c JOIN requirement_runs r ON r.owner=? AND r.project=c.project AND r.session=c.session
  JOIN node_relations n ON n.owner=r.owner AND n.project=r.project AND n.device=r.device AND n.run=r.run
  LEFT JOIN events e ON e.owner=n.owner AND e.device=n.device AND e.run IN (n.run,n.project||':'||n.run)
    AND e.seq=n.seq AND json_extract(e.payload,'$.project')=n.project
  WHERE n.kind<>'forward'
 )
 SELECT EXISTS(SELECT 1 FROM pending) pending,totals.total,c.*,x.stage target,x.from_stage,x.kind,x.reason,x.inferred,x.version,x.occurred changed,x.changes
 FROM (SELECT count(*) total FROM recent) totals LEFT JOIN chosen c ON true
 LEFT JOIN edges x ON x.project=c.project AND x.session=c.session AND x.position<=30
 ORDER BY c.occurred DESC,c.project,c.session,x.position`)
 .bind(owner,...(project?[project]:[]),owner,owner,...(project?[project]:[]),end-day*recent,end,pageSize,(page-1)*pageSize,owner).all()
 if(results[0].pending)return {pending:true}
 const total=results[0].total,groups=new Map()
 for(const row of results){
  if(row.session==null)continue
  const key=JSON.stringify([owner,row.project,row.session])
  if(!groups.has(key))groups.set(key,{id:(await digest(key)).slice(0,20),stage:row.stage,state:row.state,
   occurred:row.occurred,executions:row.executions,truncated:row.changes>30,changes:[]})
  if(row.target!=null)groups.get(key).changes.push({fromStage:row.from_stage,stage:row.target,occurred:row.changed,
   kind:row.kind,reason:row.reason||'unknown',inferred:Boolean(row.inferred),skillVersion:row.version})
 }
 return {total,recent,page,nextPage:page*pageSize<total?page+1:null,items:[...groups.values()]}
}
