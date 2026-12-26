import {Miniflare} from 'miniflare'
import {readFileSync,readdirSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {digest} from '../server/api.mjs'
import assert from 'node:assert/strict'
const key=randomBytes(32).toString('hex')
const devices=[['BuildFlow','desktop'],['BuildFlow','mobile'],['BuildFlow2','desktop']].map(([project,device])=>({project,device,key:randomBytes(32).toString('hex')}))
const more={}
for(const {key:token,project,device} of devices)more[await digest(token)]={owner:'primary',device,project,skill:'buildflow'}
const mf=new Miniflare({modules:true,scriptPath:'dist/server/index.js',d1Databases:['DB'],compatibilityDate:'2025-09-01',bindings:{BF_OWNER:'primary@example.invalid',...Object.fromEntries(Object.entries(more).map(([hash,grant])=>['BF_DEVICE_'+hash,JSON.stringify(grant)])),BF_DEVICES:JSON.stringify({[await digest(key)]:{owner:'primary',device:'test',project:'BuildFlow',skill:'buildflow'}})}})
try{
const db=await mf.getD1Database('DB')
for(const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){
 for(const sql of readFileSync('drizzle/'+file,'utf8').split('--> statement-breakpoint'))await db.prepare(sql.trim()).run()
}
const req=(path,headers={},data)=>mf.dispatchFetch('http://localhost'+path,{headers,method:data?'POST':'GET',body:data&&JSON.stringify(data)})
const signed={'oai-authenticated-user-id':'member-id','oai-authenticated-user-email':'primary@example.invalid'}
const device={'content-type':'application/json','x-buildflow-key':key}
const ev={skill:'buildflow',run:'d1-local',seq:1,occurred:Date.now(),payload:{kind:'stage',project:'BuildFlow',stage:5,attempt:1,state:'running',mode:'quick'}}
assert.equal((await req('/v1/events',device,{...ev,skill:'other'})).status,400)
assert.equal((await req('/v1/events',device,ev)).status,201)
assert.equal((await req('/v1/events',device,ev)).status,200)
assert.equal((await req('/v1/runs')).status,401)
assert.equal((await (await req('/v1/runs?project=BuildFlow',signed)).json()).runs[0].run,ev.run)
assert.equal((await (await req('/v1/runs',{'oai-authenticated-user-id':'other'})).json()).runs.length,0)
assert.equal((await req('/v1/runs/test/d1-local',{'oai-authenticated-user-id':'other'})).status,404)
assert.match(await (await req('/',signed)).text(),/个人工作区/)
assert.match(await (await req('/demo')).text(),/模拟回放/)
assert.doesNotMatch(await (await req('/',signed)).text(),/拾页书架/)
assert.equal((await req('/.local/artifacts.json')).status,404)
const sessionId='bf-'+'a'.repeat(32)
for(const {project,device:label,key:token} of devices){
 const auth={...device,'x-buildflow-key':token}
 for(const [j,fields] of [{state:'running',mode:'standard',kind:'stage'},
 {kind:'assessment',metric:'signoff',score:project==='BuildFlow'?91:63,accepted:true,ref:'2'.repeat(32)},
 {kind:'usage',tokens:600,inputTokens:500,outputTokens:100,costMicros:2520}].entries()){
  const packet={...ev,seq:j+1,run:'same-id',payload:{project,stage:2,attempt:1,sessionId,...fields}}
  assert.equal((await req('/v1/events',auth,packet)).status,201)
  assert.equal((await req('/v1/events',auth,packet)).status,200)
 }
}
for(const project of ['BuildFlow','BuildFlow2']){
 const summary=await (await req('/v1/requirements?project='+project,signed)).json()
 assert.equal(summary.requirements.find(x=>x.session===sessionId).runs,project==='BuildFlow'?2:1)
 const detail=await (await req('/v1/requirements/'+sessionId+'?project='+project+'&stage=2',signed)).json()
 assert.ok(detail.attempts.length&&detail.attempts.every(t=>t.project===project))
 assert.equal(detail.reviews.length,detail.attempts.length)
 const query='/v1/runs?project='+project+'&sessionId='+sessionId
 const {runs}=await (await req(query,signed)).json()
 assert.equal(runs.length,project==='BuildFlow'?2:1)
 assert.ok(runs.every(r=>r.project===project&&r.signals.length===2&&r.signals[0].score===(project==='BuildFlow'?91:63)&&r.tokens===600))
 assert.equal((await req(query,{'oai-authenticated-user-id':'other'})).status,404)
}
console.log('PASS scoped Worker, two projects, two devices, duplicate run IDs, isolated feedback and usage')
console.log('PASS Worker + D1: skill gate, insert, dedupe, ownership, demo isolation, file isolation')
}finally{await mf.dispose()}
