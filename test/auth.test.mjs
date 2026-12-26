import {test} from 'node:test'
import assert from 'node:assert/strict'
import {database} from '../server/sqlite.mjs'
import worker from '../server/worker.mjs'
import {digest} from '../server/api.mjs'
import {randomBytes} from 'node:crypto'

test('rotated device keys, skill markers, and per-origin write limit', async()=>{
 const env={DB:database(':memory:')}, old=randomBytes(32).toString('hex'), key=randomBytes(32).toString('hex')
 const authorize=async k=>env.BF_DEVICES=JSON.stringify({[await digest(k)]:{skill:'buildflow',owner:'primary',device:'mac',project:'Demo'}})
 const row={run:'trace',seq:1,occurred:Date.now(),payload:{kind:'stage',stage:3,state:'waiting',mode:'standard',attempt:1,project:'Demo'}}
 const push=(k,skill,ip='local')=>worker.fetch(new Request('https://example.invalid/v1/events',{method:'POST',headers:{'content-type':'application/json','x-buildflow-key':k,'cf-connecting-ip':ip},body:JSON.stringify({...row,skill})}),env)
 await authorize(old)
 assert.equal((await push(old,undefined)).status,400)
 assert.equal((await push(old,'other')).status,400)
 assert.equal((await push(old,'buildflow')).status,201)
 await authorize(key)
 assert.equal((await push(old,'buildflow')).status,401)
 assert.equal((await push(key,'buildflow')).status,200)
 env.BF_DEVICES='{}'
 assert.equal((await push(key,'buildflow')).status,401)
 let response
 for(let i=0;i<181;i++)response=await push('invalid','other','burst')
 assert.equal(response.status,429)
 env.DB.close()
})

test('private Sites ingress accepts new project names without a device registry',async t=>{
 const DB=database(':memory:')
 t.after(()=>DB.close())
 const env={DB,BF_PRIVATE_SITE_HOST:'private.chatgpt.site',BF_DEVICES:'{}'}
 const post=(project,host='private.chatgpt.site',skill='buildflow')=>worker.fetch(new Request('https://'+host+'/v1/events',{
  method:'POST',headers:{'content-type':'application/json','x-buildflow-device':'Laptop','cf-connecting-ip':'flat'},
  body:JSON.stringify({skill,run:'example',seq:1,occurred:1500,payload:{kind:'stage',project,stage:2,attempt:1,mode:'standard',state:'running'}})
 }),env)
 assert.equal((await post('A')).status,201)
 assert.equal((await post('B')).status,201)
 assert.equal((await post('Lab','foreign.chatgpt.site')).status,401)
 assert.equal((await post('A','private.chatgpt.site','other')).status,400)
 assert.equal((await post('../A')).status,400)
 const res=await worker.fetch(new Request('https://private.chatgpt.site/v1/projects'),env)
 assert.equal(res.status,401)
})

test('session title covers all rounds, including replay without extra events',async t=>{
 const DB=database(':memory:')
 t.after(()=>DB.close())
 const env={DB,BF_PRIVATE_SITE_HOST:'private.chatgpt.site',BF_OWNER:'test@example.com'}
 const url='https://private.chatgpt.site/v1/'
 const push=(run,sessionTitle)=>worker.fetch(new Request(url+'events',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'titles'},
 body:JSON.stringify({run,seq:1,occurred:1000,skill:'buildflow',sessionTitle,payload:{kind:'stage',project:'Demo',stage:1,attempt:1,mode:'standard',state:'running',sessionId:'bf-'+'a'.repeat(32)}})}),env)
 const read=async()=> (await (await worker.fetch(new Request(url+'runs?project=Demo',{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':env.BF_OWNER}}),env)).json()).runs
 assert.equal((await push('one')).status,201)
 assert.equal((await push('two','示例 · 需求平台')).status,201)
 assert.deepEqual((await read()).map(r=>r.sessionTitle),['示例 · 需求平台','示例 · 需求平台'])
 assert.equal((await push('two','示例 · 更新后的名称')).status,200)
 assert.equal((await push('two','https://example.com/private')).status,400)
 assert.deepEqual((await read()).map(r=>r.sessionTitle),['示例 · 更新后的名称','示例 · 更新后的名称'])
 assert.equal(DB.prepare('SELECT COUNT(*) AS n FROM events').bind().first().n,2)
})
