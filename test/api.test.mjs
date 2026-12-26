import {test} from 'node:test'
import assert from 'node:assert/strict'
import {api, digest} from '../server/api.mjs'
import {database} from '../server/sqlite.mjs'
const secret='test-only-'.padEnd(45,'a'), owner='a'
const env={DB:database(':memory:'), BF_DEVICES: JSON.stringify({[await digest(secret)]:{skill:'buildflow',owner,device:'laptop',project:'BuildFlow'}})}
const event=(seq,state='running')=>({skill:'buildflow',run:'work1',seq,occurred:Date.now()-10000+seq,payload:{kind:'stage',project:'BuildFlow',mode:'standard',stage:5,attempt:1,state,tokens:seq*35}})
const call=(path='runs',data,user=owner,key=secret)=>api(new Request('http://localhost/v1/'+path,{headers:{'content-type':'application/json','x-buildflow-key':key},method:data?'POST':'GET',body:data?JSON.stringify(data):undefined}),env,user)
const put=data=>call('events',data)
test('fail closed for unauthenticated requests, wrong project, private fields, malformed data',async()=>{
 assert.equal((await call('runs',null,null)).status,401)
 assert.equal((await call('events',event(1),null,'wrong')).status,401)
 for(const patch of [{text:'private'},{project:'Other'},{stage:10},{tokens:-1},{state:'unknown'},{attempt:0},{stage:'1'}, {kind:'artifact',url:'javascript:abc'}]){
 const data=event(1);Object.assign(data.payload,patch);assert.equal((await put(data)).status,400)}
})
test('late events, conflict, gap, duplicates, artifact and tenancy',async()=>{
 const a=event(2,'failed')
 assert.equal((await put(a)).status,201);assert.equal((await put(a)).status,200)
 assert.equal((await put({...a,payload:{...a.payload,state:'done'}})).status,409)
 assert.equal((await (await call()).json()).runs[0].missing,1)
 assert.equal((await put(event(1))).status,201)
 const doc={...event(3),payload:{kind:'artifact',project:'BuildFlow',stage:5,attempt:1,version:1,doc:'report',sync:'pending'}}
 assert.equal((await put(doc)).status,201)
 let [r]=(await (await call()).json()).runs
 assert.equal(r.missing,0);assert.equal(r.state,'failed');assert.equal(r.tokens,70)
 assert.equal((await (await call('runs',null,'other')).json()).runs.length,0)
 assert.equal((await call('runs/laptop/work1',null,'other')).status,404)
 assert.deepEqual((await (await call('runs/laptop/work1')).json()).events.map(e=>e.seq),[1,2,3])
 assert.equal((await (await call('runs?state=done')).json()).runs.length,0)
})
test('expired heartbeat cannot turn a client online',async()=>{
 const old={skill:'buildflow',run:'@heartbeat',seq:1,occurred:Date.now()-120000,payload:{kind:'heartbeat',project:'BuildFlow'}}
 assert.equal((await put(old)).status,201)
 assert.equal((await (await call('devices')).json()).devices[0].online,false)
})
test('iterations, independent stage states, revision references and filtered pages',async()=>{
 const first=event(1,'skipped')
 first.run='iteration2'
 first.payload={...first.payload,stage:2,mode:'professional',previousRun:'work1'}
 assert.equal((await put(first)).status,201)
 const second=event(2,'done')
 second.run=first.run
 second.payload={...second.payload,mode:'professional',revision:'abcdef123'}
 assert.equal((await put(second)).status,201)
 const release=event(3,'waiting')
 release.run=first.run
 release.payload={...release.payload,mode:'professional',stage:7,reasonCode:'approval'}
 assert.equal((await put(release)).status,201)
 const result=await (await call('runs?state=waiting&project=BuildFlow&device=laptop')).json()
 assert.equal(result.runs.length,1)
 assert.deepEqual(result.runs[0].steps,{2:'skipped',5:'done',7:'waiting'})
 assert.equal(result.runs[0].previousRun,'work1')
 const detail=await(await call('runs/laptop/iteration2')).json()
 assert.equal(detail.events[1].payload.revision,'abcdef123')
 assert.equal((await(await call('runs?limit=1')).json()).next,1)
 assert.equal((await(await call('runs?limit=1&cursor=1')).json()).next,null)
})
