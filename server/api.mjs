const send=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}})
const error=status=>send({error:status},status)
const int=(x,min=0)=>Number.isSafeInteger(x)&&x>=min
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,55}$/.test(x)
const only=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.split(' ').includes(k))
export async function digest(key){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
function valid(e,project){
 if(!only(e,'run seq occurred payload skill')||e.skill!=='buildflow'||!int(e.seq,1)||!int(e.occurred,1)||e.occurred>Date.now()+300000)return false
 const p=e.payload
 if(!p||!id(p.project)||p.project!==project)return false
 if(p.kind==='heartbeat')return e.run==='@heartbeat'&&only(p,'project kind')
 if(!id(e.run)||!int(p.stage)||p.stage>8||!int(p.attempt,1))return false
 if(p.kind==='artifact')return only(p,'kind project stage attempt doc version sync url')&&
  ['prd','prototype','design','report','test','release','review','spec','code','notes'].includes(p.doc)&&int(p.version,1)&&
  (p.sync==='verified'?typeof p.url==='string'&&/^https:\/\/[a-z0-9-]+\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(p.url):
  ['pending','failed'].includes(p.sync)&&p.url===undefined)
 return p.kind==='stage'&&only(p,'kind project stage attempt mode state tokens reasonCode previousRun category revision')&&
  ['quick','standard','professional'].includes(p.mode)&&['running','waiting','failed','done','skipped','completed'].includes(p.state)&&
  (p.category===undefined||['site','dashboard','tool','prototype','game','miniapp','app','service'].includes(p.category))&&
  (p.tokens===undefined||int(p.tokens))&&(p.previousRun===undefined||id(p.previousRun)&&p.previousRun!==e.run)&&
  (p.revision===undefined||typeof p.revision==='string'&&/^[a-f0-9]{7,40}$/.test(p.revision))&&
  (p.reasonCode===undefined||['approval','requirements','prototype','test','build','timeout','deployment','interrupted','review','dependency'].includes(p.reasonCode))
}
async function write(req,env){
 const key=req.headers.get('x-buildflow-key')
 if(!key||key.length<32||key.length>150)return error(401)
 const auth=JSON.parse(env.BF_DEVICES||'{}')[await digest(key)]
 if(!auth||!id(auth.device)||!auth.owner||auth.skill!=='buildflow')return error(401)
 if(!req.headers.get('content-type')?.startsWith('application/json'))return error(415)
 if(+req.headers.get('content-length')>4096)return error(413)
 let e
 try{const body=await req.text();if(body.length>4096)return error(413);e=JSON.parse(body)}catch{return error(400)}
 if(!valid(e,auth.project))return error(400)
 const pk=[auth.owner,auth.device,e.run,e.seq]
 const encoded=JSON.stringify(e.payload,Object.keys(e.payload).sort())
 const result=await env.DB.prepare('INSERT INTO events (owner,device,run,seq,occurred,received,payload) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,device,run,seq) DO NOTHING').bind(...pk,e.occurred,Date.now(),encoded).run()
 if(result.meta.changes)return send({accepted:true},201)
 const prev=await env.DB.prepare('SELECT occurred,payload FROM events WHERE owner=? AND device=? AND run=? AND seq=?').bind(...pk).first()
 return prev&&prev.occurred===e.occurred&&prev.payload===encoded?send({accepted:true,duplicate:true}):error(409)
}
const summary=`WITH raw AS (
 SELECT device,run,seq,occurred,payload,json_extract(payload,'$.kind') kind,
 json_extract(payload,'$.stage') stage,json_extract(payload,'$.state') state
 FROM events WHERE owner=? AND run!='@heartbeat'
), aggregate_runs AS (
 SELECT device,run,max(seq)-count(*) missing,
 min(CASE WHEN kind='stage' THEN occurred END) started,
 max(CASE WHEN kind='stage' THEN seq END) lastseq,
 max(json_extract(payload,'$.tokens')) tokens,
 max(json_extract(payload,'$.previousRun')) previousRun
 FROM raw GROUP BY device,run
), newest AS (
 SELECT device,run,stage,max(seq) seq FROM raw WHERE kind='stage' GROUP BY device,run,stage
), phases AS (
 SELECT device,run,json_group_object(stage,state) steps FROM newest JOIN raw USING (device,run,stage,seq) GROUP BY device,run
)
SELECT r.device,r.run,r.occurred,r.stage,r.state,a.started,a.missing,a.tokens,a.previousRun,p.steps,
 json_extract(r.payload,'$.project') project,json_extract(r.payload,'$.mode') mode,
 json_extract(r.payload,'$.category') category,json_extract(r.payload,'$.reasonCode') reasonCode
 FROM raw r JOIN aggregate_runs a USING(device,run) JOIN phases p USING(device,run) WHERE r.seq=a.lastseq`
async function read(url,db,owner){
 const all=async(sql,...args)=>(await db.prepare(sql).bind(owner,...args).all()).results
 if(url.pathname==='/v1/devices'){
  const ds=await all("SELECT device,max(received) received,max(CASE WHEN run='@heartbeat' THEN min(received,occurred) END) heartbeat FROM events WHERE owner=? GROUP BY device")
  return send({devices:ds.map(d=>({...d,online:d.heartbeat!=null&&Date.now()-d.heartbeat<90000}))})
 }
 const match=/^\/v1\/runs\/([\w-]+)\/([\w-]+)$/.exec(url.pathname)
 const params=url.searchParams
 const cursor=Number(params.get('cursor')||0)
 if(!int(cursor))return error(400)
 if(match){
  const rows=await all('SELECT seq,occurred,received,payload FROM events WHERE owner=? AND device=? AND run=? AND seq>? ORDER BY seq LIMIT 401',match[1],match[2],cursor)
  if(!rows.length&&!cursor)return error(404)
  return send({events:rows.slice(0,400).map(r=>({...r,payload:JSON.parse(r.payload)})),next:rows.length>400?rows[399].seq:null})
 }
 if(url.pathname!=='/v1/runs')return error(404)
 let sql='SELECT * FROM ('+summary+') WHERE 1=1',args=[]
 for(const key of ['device','project','state'])if(params.has(key)){sql+=' AND '+key+'=?';args.push(params.get(key))}
 for(const [key,op] of [['from','>='],['to','<']])if(params.has(key)){
  if(!int(+params.get(key)))return error(400)
  sql+=' AND occurred'+op+'?';args.push(+params.get(key))
 }
 const limit=Math.min(Number(params.get('limit')||30),200)
 if(!int(limit,1))return error(400)
 const rows=await all(sql+' ORDER BY occurred DESC,device,run LIMIT ? OFFSET ?',...args,limit+1,cursor)
 return send({runs:rows.slice(0,limit).map(r=>({...r,steps:JSON.parse(r.steps)})),next:rows.length>limit?cursor+limit:null})
}
export async function api(req,env,owner){
 const url=new URL(req.url)
 try{
  if(url.pathname==='/v1/events')return req.method==='POST'?await write(req,env):error(405)
  if(!owner)return error(401)
  if(req.method!=='GET')return error(405)
  return await read(url,env.DB,owner)
 }catch{return error(503)}
}
