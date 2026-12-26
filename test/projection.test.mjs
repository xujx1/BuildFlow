import {test} from 'node:test'
import assert from 'node:assert/strict'
import {api,digest} from '../server/api.mjs'
import {database} from '../server/sqlite.mjs'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'

const sessionId='bf-'+'a'.repeat(32)
const stage={kind:'stage',project:'Demo',stage:5,attempt:1,state:'running',mode:'standard',sessionId}
async function setup(t,DB=database(':memory:')){
 t.after(()=>DB.close())
 const key=randomBytes(24).toString('hex')
 const env={DB,BF_DEVICES:JSON.stringify({[await digest(key)]:{owner:'me',device:'desk',skill:'buildflow',project:'Demo'}})}
 const read=(path='requirements?project=Demo',owner='me')=>api(new Request('http://localhost/v1/'+path),env,owner)
 const post=(seq,p={},title)=>api(new Request('http://localhost/v1/events',{method:'POST',headers:{'content-type':'application/json','x-buildflow-key':key},body:JSON.stringify({skill:'buildflow',run:'task',seq,occurred:1000+seq,sessionTitle:title,payload:p.kind?p:{...stage,...p}})}),env)
 const rows=sql=>DB.prepare(sql).bind().all().results
 return {DB,read,post,rows}
}
test('upgrade preserves titles, merges sessions, separates unidentified runs',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'flow-migration-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'old.sqlite'),old=new DatabaseSync(file)
 old.exec('CREATE TABLE versions(name TEXT PRIMARY KEY)')
 for(const name of ['0000_flowery_marauders.sql','0001_session_titles.sql']){
  old.exec(readFileSync('drizzle/'+name,'utf8'))
  old.prepare('INSERT INTO versions VALUES(?)').run(name)
 }
 old.prepare('INSERT INTO session_titles VALUES(?,?,?)').run('me',sessionId,'Reader')
 for(const run of ['first','Demo:second','legacy'])old.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?)').run('me','desk',run,1,11,12,JSON.stringify({...stage,sessionId:run==='legacy'?undefined:sessionId}))
 old.close()
 const {read,rows}=await setup(t,database(file))
 let r=await read()
 for(let i=0;i<3&&r.status===202;i++)r=await read()
 assert.equal(r.status,200)
 const list=(await r.json()).requirements
 assert.equal(list.length,2)
 assert.equal(list.find(x=>x.session===sessionId).runs,2)
 assert.equal(list.find(x=>x.session===sessionId).title,'Reader')
 assert.equal(rows('select * from events').length,3)
 assert.equal(rows('select * from session_titles').length,1)
 assert.equal(rows('select * from requirement_runs').length,3)
})
test('late attempts recalculate edges, scores and versioned artifacts without duplicates',async t=>{
 const {post,rows,read}=await setup(t)
 assert.equal((await post(1,{},'Example')).status,201)
 const back={attempt:2,fromStage:6,fromAttempt:1,changeCode:'return'}
 assert.equal((await post(3,back)).status,201)
 assert.equal((await post(2,{stage:6,state:'failed',reasonCode:'review',reviewerScore:60,reviewerPassed:false})).status,201)
 assert.equal((await post(3,back)).status,200)
 assert.equal((await post(3,{...back,state:'waiting'})).status,409)
 const doc={kind:'artifact',project:'Demo',stage:5,attempt:2,doc:'code',version:1,sync:'pending'}
 assert.equal((await post(4,doc)).status,201)
 assert.equal((await post(5,{...doc,sync:'verified',url:'https://example.feishu.cn/docx/abcdefghijklmnop'})).status,201)
 assert.equal((await post(6,{attempt:2,state:'done',elapsedMs:3})).status,201)
 assert.equal(rows('select * from nodes').length,2)
 assert.equal(rows('select * from node_attempts').length,3)
 assert.equal(rows('select * from node_reviews')[0].score,60)
 assert.deepEqual(rows('select source from node_relations order by seq').map(x=>x.source),['unknown','ai'])
 assert.equal(rows('select * from artifacts').length,1)
 assert.equal((await (await read('materials?project=Demo')).json())[0].sync,'verified')
 const detail=await (await read('requirements/'+sessionId+'?project=Demo&stage=5')).json()
 assert.deepEqual(detail.attempts.map(x=>x.attempt),[1,2])
 assert.equal(detail.attempts[1].elapsed,3)
 assert.equal((await read(undefined,null)).status,401)
 assert.equal((await read(undefined,'another')).status,404)
 assert.equal((await read('requirements?project=Other')).status,404)
})
test('a failed batch rolls back completely and raw events support retry',async t=>{
 const {DB,post,rows,read}=await setup(t)
 assert.deepEqual((await (await read()).json()).requirements,[])
 DB.prepare("CREATE TRIGGER fault BEFORE INSERT ON nodes BEGIN SELECT RAISE(ABORT,'fault'); END").bind().run()
 assert.equal((await post(1)).status,503)
 assert.equal(rows('select * from events').length,1)
 assert.equal(rows('select * from requirement_runs').length,0)
 assert.equal((await (await read('runs')).json()).runs.length,1)
 DB.prepare('DROP TRIGGER fault').bind().run()
 assert.equal((await post(1)).status,200)
 assert.equal(rows('select * from nodes').length,1)
 assert.equal(rows('select * from events').length,1)
})


test('an older revision arriving out of order cannot leave obsolete current nodes',async t=>{
 const {post,rows}=await setup(t)
 assert.equal((await post(2,{requirementVersion:1})).status,201)
 assert.equal((await post(1,{stage:1,attempt:2,requirementVersion:2})).status,201)
 assert.deepEqual(rows('select stage from nodes order by stage').map(x=>x.stage),[1])
 assert.equal(rows('select * from node_attempts').length,2)
})
test('renames survive interrupted projection and read recovery without replaying the title',async t=>{
 const {DB,post,read}=await setup(t)
 assert.equal((await post(1,{},'First')).status,201)
 DB.prepare("CREATE TRIGGER fault BEFORE INSERT ON nodes BEGIN SELECT RAISE(ABORT,'fault'); END").bind().run()
 assert.equal((await post(2,{state:'waiting'},'Revised')).status,503)
 DB.prepare('DROP TRIGGER fault').bind().run()
 assert.equal((await (await read()).json()).requirements[0].title,'Revised')
})

