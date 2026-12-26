import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {database} from '../server/sqlite.mjs'
import {api,digest} from '../server/api.mjs'
import worker from '../server/worker.mjs'
test('workspace and knowledge isolation, matching approved archive and authenticated reads',async()=>{
 const keys={},db=database(':memory:'),env={DB:db,BF_OWNER:'owner',BF_DOCS:'[]'}
 const projects=['Alpha','Beta']
 for(const project of projects)keys[await digest(project.repeat(9))]={owner:'primary',skill:'buildflow',device:'mac',project}
 env.BF_DEVICES=JSON.stringify(keys)
 function get(path,owner='owner'){
  const headers=owner?{'oai-authenticated-user-id':owner,'oai-authenticated-user-email':owner}:{}
  return worker.fetch(new Request('https://example.invalid/v1/'+path,{headers}),env)
 }
 const url='https://my.feishu.cn/docx/abcdefghijklmnop'
 for(const project of projects){
  const common={project,stage:8,attempt:1}
  const push=(seq,extra)=>worker.fetch(new Request('https://example.invalid/v1/events',{method:'POST',
   headers:{'Content-Type':'application/json','x-buildflow-key':project.repeat(9)},
   body:JSON.stringify({skill:'buildflow',run:'shared1',seq,occurred:Date.now(),payload:{...common,...extra}})}),env)
  const note={kind:'knowledge',product:'c',summary:project+' 筛选后返回列表时应保留搜索条件。',url}
  assert.equal((await push(3,note)).status,409)
  assert.equal((await push(1,{kind:'artifact',doc:'review',version:1,sync:'verified',url})).status,201)
  assert.equal((await push(2,{kind:'stage',mode:'standard',product:'c',state:'completed'})).status,201)
  assert.equal((await push(3,{...note,summary:'see https://example.invalid'})).status,400)
  assert.equal((await push(3,{...note,project:'Other'})).status,400)
  assert.equal((await push(3,note)).status,201)
 }
 assert.deepEqual((await(await get('projects')).json()).projects,projects)
 assert.equal((await get('runs')).status,400)
 for(const project of projects){
  const r=(await(await get('runs?project='+project)).json()).runs[0]
  assert.equal(r.run,'shared1')
  assert.equal(r.stageStats[8].attempt,1)
  const d=await(await get('runs/mac/shared1?project='+project)).json()
  assert.deepEqual(d.events.map(e=>e.payload.project),Array(3).fill(project))
 }
 for(const path of ['runs','materials','knowledge','devices']){
  const q=path+'?project=Alpha'
  assert.equal((await get(q,null)).status,401)
  assert.equal((await get(q,'someone')).status,404)
  assert.doesNotMatch(await(await get(q)).text(),/Beta/)
 }
 assert.equal((await get('runs/mac/Beta1?project=Alpha')).status,404)
 assert.equal((await(await get('knowledge?project=Alpha&product=b')).json()).entries.length,0)
 assert.equal((await(await get('knowledge?project=Alpha&q=筛选')).json()).entries.length,1)
 assert.equal((await(await get('knowledge?project=Alpha&q=Beta')).json()).entries.length,0)
 db.close()
})

test('a partial reviewer score cannot be presented as unanimous approval',async()=>{
 const secret='test-session-only-'.repeat(3),db=database(':memory:')
 const env={DB:db,BF_DEVICES:JSON.stringify({[await digest(secret)]:{owner:'primary',skill:'buildflow',device:'mac',project:'Demo'}})}
 const review=(score,pass)=>worker.fetch(new Request('https://example.invalid/v1/events',{method:'POST',headers:{
  'Content-Type':'application/json','x-buildflow-key':secret},body:JSON.stringify({skill:'buildflow',run:'demo',seq:1,
   occurred:Date.now(),payload:{kind:'stage',project:'Demo',stage:5,attempt:1,mode:'standard',state:'done',
    reviewerScore:score,reviewerPassed:pass}})}),env)
 assert.equal((await review(70,true)).status,400)
 assert.equal((await review(100,true)).status,201)
 db.close()
})

test('individual device grants coexist with the protected legacy registry',async t=>{
 const DB=database(':memory:');t.after(()=>DB.close())
 const one='a'.repeat(40),two='b'.repeat(40)
 const grant=project=>({owner:'primary',project,device:'desktop',skill:'buildflow'})
 const env={DB,BF_DEVICES:JSON.stringify({[await digest(one)]:grant('A')}),
  ['BF_DEVICE_'+await digest(two)]:JSON.stringify(grant('B'))}
 const projects=async owner=>(await (await api(new Request('https://example.invalid/v1/projects'),env,owner)).json()).projects
 assert.deepEqual(await projects('primary'),['A','B'])
 assert.deepEqual(await projects('other'),[])
 for(const [key,project,expected] of [[one,'A',201],[two,'B',201],[two,'A',400],[one,'B',400]]){
  const body={skill:'buildflow',run:'same',seq:1,occurred:10000,payload:{kind:'stage',project,stage:0,attempt:1,state:'running',mode:'standard'}}
  const response=await api(new Request('https://example.invalid/v1/events',{method:'POST',headers:{'x-buildflow-key':key,'content-type':'application/json'},body:JSON.stringify(body)}),env)
  assert.equal(response.status,expected)
 }
})
