import {test} from 'node:test'
import assert from 'node:assert/strict'
import {quality} from '../server/quality.mjs'
import {api,digest} from '../server/api.mjs'
import {database} from '../server/sqlite.mjs'

test('ordered retests survive projection without cross-version or run contamination',()=>{
 const item={metric:'case',ref:'x',requirement:'A',stage:6,requirementVersion:2}
 const signals=['planned','failed','passed','passed'].map((result,i)=>({...item,result,seq:i+2,occurred:10+i}))
 const x=quality([{run:'one',signals:[...signals.reverse(),{...item,result:'failed',seq:1,requirementVersion:1}],requirementVersion:2},
 {run:'two',signals:[{...item,result:'skipped',seq:1}],requirementVersion:2}])
 assert.equal(x.passed,1)
 assert.equal(x.firstPassed,0)
 assert.equal(x.recovered,1)
 assert.deepEqual(x.cases[0].history.map(e=>e.result),['planned','failed','passed','passed'])
 assert.equal(x.targets,2)
 assert.equal(x.covered,1)
})
test('coverage includes missing runs, zero costs and separate estimates',()=>{
 const u={kind:'usage',inputTokens:100,outputTokens:20,usageSource:'host'}
 const x=quality([{run:'a',signals:[{...u,costMicros:0},{...u,estimateMicros:75}]},{run:'b'}])
 assert.equal(x.input,200)
 assert.equal(x.output,40)
 assert.equal(x.cost,0)
 assert.equal(x.estimate,75)
 assert.equal(x.meteredRuns,1)
 assert.equal(x.pricedRuns,1)
 assert.equal(quality([{run:'b'}]).input,null)
})
test('release decision wait is separate from deployment and stale attempts',()=>{
 const x=quality([{run:'a',signals:[
 {kind:'stage',stage:7,attempt:1,occurred:10,state:'waiting',reasonCode:'approval'},
 {kind:'stage',stage:7,attempt:1,occurred:6010,state:'skipped',skipReason:'local'}]}])
 assert.equal(x.items[0].decisionMs,6000)
 assert.equal(x.items[0].skipReason,'local')
})
const key='fixture'.repeat(6),project='Demo',sessionId='bf-'+'1'.repeat(32)
const env={DB:database(':memory:'),BF_DEVICES:JSON.stringify({[await digest(key)]:{skill:'buildflow',owner:'me',device:'d',project}})}
const put=async(seq,props)=>(await api(new Request('http://localhost/v1/events',{method:'POST',
 headers:{'content-type':'application/json','x-buildflow-key':key},body:JSON.stringify({run:'work',skill:'buildflow',seq,occurred:1000+seq,
 payload:{kind:'stage',stage:7,attempt:1,mode:'professional',state:'done',sessionId,project,...props}})}),env,'me')).status
test('only accept safe scoped release, criteria and skip metadata',async()=>{
 const release={decision:'authorized',releaseVersion:4,releaseUrl:'https://example.chatgpt.site',buildDigest:'a'.repeat(64)}
 for(const releaseUrl of ['file:///temp','https://example.chatgpt.site/?redirect=bad','https://evil.example'])assert.equal(await put(1,{...release,releaseUrl}),400)
 assert.equal(await put(1,release),201)
 assert.equal(await put(2,{state:'skipped',skipReason:'private text'}),400)
 assert.equal(await put(2,{state:'skipped',skipReason:'local'}),201)
 const grade={product:'b',quality:100,checks:15,weights:[25,25,25,25],threshold:80,rubricVersion:1,resourceSource:'cache'}
 assert.equal(await put(3,{...grade,criteria:['目标','证据','<b>','风险']}),400)
 assert.equal(await put(3,{...grade,criteria:['目标','证据','范围','风险']}),201)
})
