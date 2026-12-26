import {Miniflare} from 'miniflare'
import {readFileSync,readdirSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {digest} from '../server/api.mjs'
import assert from 'node:assert/strict'
const key=randomBytes(32).toString('hex')
const mf=new Miniflare({modules:true,scriptPath:'dist/server/index.js',d1Databases:['DB'],compatibilityDate:'2025-09-01',bindings:{BF_OWNER:'primary@example.invalid',BF_DEVICES:JSON.stringify({[await digest(key)]:{owner:'primary',device:'test',project:'BuildFlow',skill:'buildflow'}})}})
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
assert.equal((await (await req('/v1/runs',signed)).json()).runs[0].run,ev.run)
assert.equal((await (await req('/v1/runs',{'oai-authenticated-user-id':'other'})).json()).runs.length,0)
assert.equal((await req('/v1/runs/test/d1-local',{'oai-authenticated-user-id':'other'})).status,404)
assert.match(await (await req('/',signed)).text(),/个人工作区/)
assert.match(await (await req('/demo')).text(),/模拟回放/)
assert.doesNotMatch(await (await req('/',signed)).text(),/拾页书架/)
assert.equal((await req('/.local/artifacts.json')).status,404)
console.log('PASS Worker + D1: skill gate, insert, dedupe, ownership, demo isolation, file isolation')
}finally{await mf.dispose()}
