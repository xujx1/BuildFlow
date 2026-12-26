import {test} from 'node:test'
import assert from 'node:assert/strict'
import {api,digest} from '../server/api.mjs'
import {database} from '../server/sqlite.mjs'

test('trace receipts, tenant-scoped links, retries and wall time',async t=>{
 const DB=database(':memory:'),key='demo'.repeat(10),sessionId='bf-'+'f'.repeat(32),run='a'.repeat(32)
 t.after(()=>DB.close())
 const env={DB,BF_DEVICES:JSON.stringify({[await digest(key)]:{owner:'one',device:'desk',project:'Demo',skill:'buildflow'}}),
    BF_LANGFUSE_PROJECTS:JSON.stringify({one:{Demo:'example123'}})}
 const rows=async(owner='one')=>(await(await api(new Request('https://example.invalid/v1/runs'),env,owner)).json()).runs
 const start=Date.now()-10000
 async function write(seq,ms,state,extra={},id=run){
  const payload={project:'Demo',kind:'stage',stage:3,attempt:1,sessionId,state,mode:'standard',...extra}
  const e={run:id,seq,skill:'buildflow',occurred:start+ms,payload:state?payload:extra}
  return (await api(new Request('https://example.invalid/v1/events',{method:'POST',headers:{'X-BuildFlow-Key':key,'Content-Type':'application/json'},body:JSON.stringify(e)}),env,null)).status
 }
 const traceId=(await digest([sessionId,'Demo',run].join(':'))).slice(0,32)
 const receipt={kind:'trace',project:'Demo',sessionId,traceId}
 assert.equal(await write(1,0,'running'),201)
 let [r]=await rows()
 assert.equal(r.elapsedMs,r.asOf-start)
 assert.equal(r.traceUrl,null)
 assert.equal(await write(2,100,'waiting'),201)
 assert.equal(await write(3,140,'failed'),201)
 assert.equal((await rows())[0].elapsedMs,140)
 assert.equal(await write(5,5000,'completed',{attempt:2}),201)
 assert.equal((await rows())[0].elapsedMs,null)
 assert.equal(await write(4,370,'running',{attempt:2}),201)
 assert.equal(await write(6,8000,null,{...receipt,traceId:'1'.repeat(32)}),400)
 assert.equal(await write(6,8000,null,receipt),201)
 ;[r]=await rows()
 assert.equal(r.elapsedMs,5000)
 assert.equal(r.traceId,traceId)
 assert.equal(r.traceUrl,'https://jp.cloud.langfuse.com/project/example123/traces/'+traceId)
 assert.equal(r.sessionUrl,'https://jp.cloud.langfuse.com/project/example123/sessions/'+sessionId)
 assert.deepEqual(await rows('two'),[])
 env.BF_LANGFUSE_PROJECTS='{"two":{"Demo":"example123"}}'
 assert.equal((await rows())[0].traceUrl,null)
 env.BF_LANGFUSE_PROJECTS='invalid'
 assert.equal((await rows())[0].traceUrl,null)
 assert.equal(await write(1,0,'completed',{},'orphan'),201)
 assert.equal((await rows()).find(r=>r.run==='orphan').elapsedMs,null)
})
