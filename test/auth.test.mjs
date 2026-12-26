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
