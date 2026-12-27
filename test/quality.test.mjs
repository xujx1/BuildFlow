import test from 'node:test'
import assert from 'node:assert/strict'
import {api,digest} from '../server/api.mjs'
import {database} from '../server/sqlite.mjs'
async function setup(t){
 const DB=database(':memory:'),key='t'.repeat(36)
 t.after(()=>DB.close())
 const env={DB,BF_DEVICES:JSON.stringify({[await digest(key)]:{owner:'one',device:'dev',project:'Demo',skill:'buildflow'}})}
 let seq=0
 const write=async(payload,occurred=(seq+1)*1000,expected=201)=>{
  const response=await api(new Request('https://local/v1/events',{method:'POST',headers:{'x-buildflow-key':key,'content-type':'application/json'},
   body:JSON.stringify({skill:'buildflow',run:'demo',seq:++seq,occurred,payload:{project:'Demo',attempt:1,sessionId:'bf-'+'a'.repeat(32),...payload}})}),env)
  assert.equal(response.status,expected)
 }
 const step=(stage,state,more={},at)=>write({kind:'stage',stage,state,mode:'standard',...more},at)
 const row=async()=>(await (await api(new Request('https://local/v1/runs?project=Demo'),env,'one')).json()).runs[0]
 return {row,write,step}
}
test('clock regressions invalidate execution even if end is after origin',async t=>{
 const {step,row}=await setup(t)
 await step(1,'running');await step(1,'waiting',{},5000);await step(1,'done')
 assert.equal((await row()).elapsedMs,null)
})
test('revision invalidates downstream snapshots but keeps old attempts',async t=>{
 const {step,row}=await setup(t)
 await step(1,'running');await step(1,'done');await step(2,'running');await step(2,'done')
 await step(3,'superseded',{reasonCode:'revision'})
 await step(1,'running',{attempt:2,changeCode:'revision',fromStage:3,fromAttempt:1})
 const r=await row()
 assert.equal(r.steps[2],'stale');assert.equal(r.stageStats[2].attempt,1)
 assert.equal(r.stageStats[2].requirementVersion,1);assert.equal(r.requirementVersion,2)
 await step(2,'running',{attempt:2});assert.equal((await row()).steps[2],'running')
})
test('feedback is typed, project scoped and never advances a stage',async t=>{
 const {step,row,write}=await setup(t)
 await step(1,'running');await step(1,'done',{decision:'accepted',reviewerScore:100,reviewerPassed:true})
 const event={kind:'assessment',stage:1,metric:'rescore',score:86,reason:'evidence',ref:'a'.repeat(32)}
 await write(event);assert.equal((await row()).state,'done')
 assert.equal((await row()).signals.at(-1).score,86)
 await write({...event,comment:'private'},4000,400)
 await write({...event,score:101},5000,400)
 await write({...event,stage:8},6000,409)
})

test('quality metrics preserve evidence, deduplicate overlapping executions and avoid phantom coverage',async ()=>{
 const {quality}=await import('../server/quality.mjs')
 const events=[
  {kind:'stage',stage:1,attempt:1,decision:'accepted',quality:100,reviewerScore:100},
  {kind:'stage',stage:1,attempt:1,decision:'accepted',quality:100,reviewerScore:100},
  {metric:'rescore',stage:1,attempt:1,reason:'evidence',score:90},
  {metric:'defect',ref:'i',stage:6,attempt:1,sourceStage:1,sourceAttempt:1,points:8},
  {metric:'resolved',ref:'i',stage:6,attempt:2},
  {metric:'case',ref:'a',requirement:'one',result:'failed'},
  {metric:'case',ref:'a',requirement:'one',result:'passed'},
  {metric:'case',ref:'b',requirement:'two',result:'planned'},
  {metric:'signoff',accepted:true,score:88},
  {kind:'usage',costMicros:15},{kind:'usage'}]
 const a={project:'P',device:'d',run:'1',started:100,elapsedMs:200,signals:events.map((e,i)=>({...e,occurred:100+i}))}
 const b={...a,run:'2',started:200,signals:[]}
 const x=quality([a,b])
 assert.equal(x.activeMs,300);assert.equal(x.wallMs,300)
 assert.equal(x.adopted,1);assert.equal(x.decided,1)
 assert.equal(x.items[0].adjusted,82);assert.equal(x.items[0].changes[0].delta,-10)
 assert.equal(x.defects[0].repairMs,1);assert.equal(x.signoff.score,88)
 assert.deepEqual([x.passed,x.executed,x.cases.length,x.covered,x.targets],[1,1,2,1,2])
 assert.deepEqual([x.cost,x.priced,x.samples],[15,1,2])
 assert.equal(quality([a,{...b,started:500}]).wallMs,600)
 assert.equal(quality([a,{...b,elapsedMs:null}]).activeMs,null)
 assert.equal(quality([]).cost,null)
})

test('old approvals, prior cases and late old events cannot validate the next requirement',async t=>{
 const {quality}=await import('../server/quality.mjs')
 const {step,row,write}=await setup(t)
 await step(1,'running');await step(2,'waiting',{reviewerScore:100,reviewerPassed:true})
 const signal={kind:'assessment',stage:2,ref:'f'.repeat(32)}
 await write({...signal,metric:'rescore',score:82,reason:'correction'})
 await step(2,'done',{reviewerScore:100,reviewerPassed:true,decision:'accepted'})
 await write({...signal,metric:'case',ref:'c'.repeat(32),result:'passed',requirement:'a'.repeat(32)})
 await write({...signal,metric:'signoff',ref:'d'.repeat(32),score:86,accepted:true})
 assert.equal(quality([await row()]).items[0].adjusted,82)
 await step(1,'running',{attempt:2,requirementVersion:2})
 await step(2,'done',{requirementVersion:1})
 const r=await row()
 assert.equal(r.steps[2],'stale')
 assert.equal(quality([r]).signoff,undefined)
 assert.equal(quality([r]).passed,0)
 await write({...signal,metric:'rescore',stage:1,attempt:2,ref:'1'.repeat(32),score:99,reason:'correction'},9000,409)
})
test('signoff cannot bypass a rejection, or be added to a closed execution',async t=>{
 const {step,write}=await setup(t)
 const mark={kind:'assessment',metric:'signoff',stage:6,accepted:true,score:94,ref:'1'.repeat(32)}
 await step(6,'done')
 await write({...mark,accepted:false,score:50})
 await write({...mark,ref:'2'.repeat(32)},3000,409)
 await write({kind:'stage',stage:8,state:'completed',mode:'standard'},4000,409)
 await write({kind:'stage',stage:8,state:'completed',mode:'standard',sessionId:undefined},5000,409)
 await step(5,'done',{attempt:2})
 await step(6,'done',{attempt:2})
 await write({...mark,ref:'3'.repeat(32),attempt:2})
 await step(8,'completed')
 await write({...mark,ref:'4'.repeat(32),attempt:2},10000,409)
})
test('project handbook is versioned independently of demand runs',async t=>{
 const DB=database(':memory:'),env={DB,BF_PRIVATE_SITE_HOST:'test.chatgpt.site'}
 t.after(()=>DB.close())
 const endpoint='https://test.chatgpt.site/v1/'
 const save=(version,extra={})=>api(new Request(endpoint+'events',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({run:'@baseline-c',seq:version,skill:'buildflow',occurred:version,
   payload:{kind:'baseline',project:'Demo',product:'c',summary:'项目知识库的架构和数据存储说明',url:'https://my.feishu.cn/docx/'+'a'.repeat(18),...extra}})}),env)
 const get=async path=>(await api(new Request(endpoint+path),env,'primary')).json()
 assert.equal((await save(1,{url:'https://example.invalid'})).status,400)
 assert.equal((await save(1,{product:'b'})).status,400)
 assert.equal((await save(1)).status,201)
 assert.equal((await save(1)).status,200)
 assert.equal((await save(2)).status,201)
 assert.equal((await get('runs?project=Demo')).runs.length,0)
 assert.equal((await get('knowledge?project=Demo&product=b')).entries.length,0)
 assert.deepEqual((await get('knowledge?project=Demo')).entries.map(k=>[k.kind,k.version]),[['baseline',2],['baseline',1]])
})
test('returns use source verdicts and preserve multiple retries without duplicating transitions',async t=>{
 const {step,row}=await setup(t)
 await step(2,'failed',{decision:'rejected',reasonCode:'rejected'})
 const back={attempt:2,changeCode:'return',fromStage:2,fromAttempt:1}
 await step(1,'running',back)
 await step(1,'failed',{...back,reasonCode:'review',reviewerPassed:false,reviewerScore:75})
 await step(1,'done',{attempt:3,changeCode:'retry',fromStage:1,fromAttempt:2})
 await step(6,'failed',{reasonCode:'test'})
 await step(5,'running',{attempt:2,fromStage:6,fromAttempt:1,changeCode:'return'})
 await step(6,'done',{attempt:2,fromStage:5,fromAttempt:2,changeCode:'repeat'})
 assert.deepEqual((await row()).returns.map(x=>[x.fromStage,x.stage,x.attempt,x.source,x.reasonCode]),
  [[2,1,2,'human','rejected'],[1,1,3,'ai','review'],[6,5,2,'unknown','test']])
})
