import {test} from 'node:test'
import assert from 'node:assert/strict'
import {database} from '../server/sqlite.mjs'
import worker from '../server/worker.mjs'
import {catchUp} from '../server/projection.mjs'
test('separate primary from members and report a pending legacy projection without writing',async t=>{
 const db=database(':memory:'),env={DB:db,BF_OWNER:'primary@example.invalid'}
 t.after(()=>db.close())
 const read=async(email,options={})=>{
  const req=new Request('https://site.invalid/mcp',{method:'POST',headers:{'oai-authenticated-user-id':'other','oai-authenticated-user-email':email},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'buildflow_dashboard',arguments:options}})})
  return (await (await worker.fetch(req,env)).json()).result
 }
 const now=Date.now()
 for(const i of [1,2]){
  const event={kind:'stage',project:'Reading',stage:5,attempt:1,state:'running',mode:'standard',product:'b'}
  db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?)').bind('primary','demo','Reading:stage-'+i,1,now,now,JSON.stringify(event)).run()
 }
 const pending=await read(env.BF_OWNER)
 assert.equal(pending.isError,true)
 assert.match(pending.content[0].text,/同步/)
 assert.equal(db.prepare('SELECT count(*) AS n FROM requirement_runs').bind().first().n,0)
 assert.equal(JSON.parse((await read('someone@example.invalid')).content[0].text).total,0)
 assert.equal(JSON.parse((await read(env.BF_OWNER,{project:'Another'})).content[0].text).total,0)
 await catchUp(db,'primary')
 assert.equal(JSON.parse((await read(env.BF_OWNER)).content[0].text).total,2)
})
