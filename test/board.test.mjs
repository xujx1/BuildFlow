import {test} from 'node:test'
import assert from 'node:assert/strict'
import {database} from '../server/sqlite.mjs'
import worker from '../server/worker.mjs'
import {readFileSync} from 'node:fs'
const request=(path,owner,body)=>new Request('https://test.invalid'+path,{
 headers:owner?{'oai-authenticated-user-id':owner,'content-type':'application/json'}:{},
 ...(body?{method:'POST',body:JSON.stringify(body)}:{})})
const call=(env,method,params={},owner='me')=>worker.fetch(request('/mcp',owner,{jsonrpc:'2.0',id:2,method,params}),env)
const args=options=>({name:'buildflow_dashboard',arguments:options})
test('private developer board and read-only tool discovery',async()=>{
 const env={}
 assert.equal((await worker.fetch(request('/dev','me'),env)).status,200)
 assert.notEqual((await worker.fetch(request('/dev',null),env)).status,200)
 assert.equal((await call(env,'tools/call',args({}),null)).status,401)
 const discover=await (await call(env,'server/discover')).json()
 assert.ok(discover.result.supportedVersions.includes('2026-07-28'))
 const {result}=await (await call(env,'tools/list')).json()
 assert.deepEqual(result.tools.map(t=>t.name),['buildflow_dashboard'])
 assert.equal(result.tools[0].annotations.readOnlyHint,true)
 for(const input of [{owner:'other'},{page:0},{pageSize:51},{recent:6},{project:'../admin'}])
  assert.equal((await (await call(env,'tools/call',args(input))).json()).error.code,-32602)
 assert.ok((await (await call(env,'tools/call',{name:'write'})).json()).error)
 assert.ok((await (await call(env,'tools/call',args({}))).json()).error)
})
test('Sites can provision the tool schema without a visitor but cannot read their data',async()=>{
 const env={get DB(){return {prepare(){assert.fail('Discovery touched private data')}}}}
 for(const method of ['server/discover','initialize','tools/list']){
  const response=await call(env,method,{},null)
  assert.equal(response.status,200)
  const {result}=await response.json()
  if(method==='tools/list')assert.deepEqual(result.tools.map(t=>t.name),['buildflow_dashboard'])
  else assert.ok(result.capabilities.tools)
 }
 assert.equal((await call(env,'tools/call',args({}),null)).status,401)
 assert.equal((await call(env,'unknown',{},null)).status,401)
 assert.equal((await worker.fetch(request('/v1/projects',null),env)).status,401)
})
test('separate projects, combine repeated runs, group returns and hide identifiers',async t=>{
 const db=database(':memory:'),env={DB:db}
 t.after(()=>db.close())
 const now=Date.now(),session='bf-'+'b'.repeat(32)
 for(const [n,user,project,age] of [[1,'me','Book',0],[2,'me','Book',1],[3,'me','Game',2],[4,'other','Book',0],[5,'me','Old',36]]){
  const keys=['member:'+user,project,'private-device','private-run-'+n],at=now-age*86400000
  db.prepare('INSERT INTO requirement_runs(owner,project,device,run,session,event_count,occurred,state,stage,session_count,missing) VALUES(?,?,?,?,?,1,?,?,?,1,0)')
   .bind(...keys,session,at,n===1?'waiting':'completed',n===1?2:8).run()
  for(const seq of [1,2])db.prepare('INSERT INTO node_relations VALUES(?,?,?,?,5,?,?,6,1,?,?,?,?,?)')
   .bind(...keys,seq+1,seq,'return','unknown','build',at,seq===1?0:1).run()
 }
 const read=async options=>{
  const r=await (await call(env,'tools/call',args(options))).json()
  assert.doesNotMatch(JSON.stringify(r),/private-device|private-run|bf-bbbb|member:|Old/)
  return JSON.parse(r.result.content[0].text)
 }
 const first=await read({pageSize:1})
 assert.equal(first.total,2)
 assert.equal(first.items.length,1)
 assert.equal(first.nextPage,2)
 assert.equal(first.items[0].state,'waiting')
 assert.equal(first.items[0].executions,2)
 assert.equal(first.items[0].changes.length,4)
 assert.equal(first.items[0].changes.filter(x=>x.inferred).length,2)
 const second=await read({pageSize:1,page:2})
 assert.notEqual(first.items[0].id,second.items[0].id)
 assert.equal(second.nextPage,null)
 assert.equal((await read({project:'Book'})).total,1)
 assert.deepEqual(await read({pageSize:1}),first)
 assert.equal(db.prepare('SELECT count(*) AS n FROM requirement_runs').bind().first().n,5)
})
test('skill handoff includes a reproduction, the tested build and independent retest',()=>{
 for(const name of ['code','verify']){
  const text=readFileSync(new URL('../.agents/skills/buildflow-'+name+'/SKILL.md',import.meta.url),'utf8')
  for(const word of ['最小复现','构建标识','复测'])assert.ok(text.includes(word),name+' '+word)
 }
})
