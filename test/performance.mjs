import {database} from '../server/sqlite.mjs'
import {api} from '../server/api.mjs'
import assert from 'node:assert/strict'
const DB=database(':memory:')
const insert=DB.prepare('INSERT INTO events VALUES (?,?,?,?,?,?,?)')
const now=Date.now()
for(let d=0;d<10;d++)for(let r=0;r<50;r++)for(let seq=1;seq<=20;seq++){
 const payload={kind:'stage',state:seq===20?'completed':'running',project:'Demo',stage:seq%9,attempt:Math.floor(seq/9)+1,tokens:seq}
 insert.bind('self','dev'+d,'task'+r,seq,now+seq,now+seq,JSON.stringify(payload)).run()
}
const latency=[]
for(let i=0;i<20;i++){
 const start=performance.now()
 const body=await(await api(new Request('http://localhost/v1/runs'),{DB},'self')).json()
 assert.equal(body.runs.length,30)
 assert.equal(body.runs[0].tokens,20)
 latency.push(performance.now()-start)
}
const value=latency.sort((a,b)=>a-b)[18]
console.log('10 devices, 10000 events, sample 20, local SQLite P95 ms',value.toFixed(1))
assert(value<500)
DB.close()
