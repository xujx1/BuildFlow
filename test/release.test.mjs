import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {createInterface} from 'node:readline'

test('offline demo and isolated project survive an interrupted send', {timeout:45000}, async t=>{
 const cli='scripts/bf.py'
 assert.ok(existsSync(cli),'missing offline BuildFlow launcher')
 const home=mkdtempSync(join(tmpdir(),'bf clean ')),root=join(home,'work')
 mkdirSync(root)
 const env={PATH:process.env.PATH,HOME:home,CODEX_THREAD_ID:'synthetic-release-test',BF_URL:'https://example.invalid',BF_SITE_ACCESS:'ignore'}
 const opts=['--root',root,'--project','Bookshelf']
 let server
 async function stop(){
  if(server && server.exitCode===null && !server.signalCode){
   const ended=once(server,'exit')
   server.kill()
   await ended
  }
 }
 t.after(async()=>{await stop();rmSync(home,{recursive:true,force:true})})
 async function listen(...args){
  server=spawn('python3',['-B',cli,...args],{env,stdio:['ignore','pipe','inherit']})
  const lines=createInterface({input:server.stdout})
  for await(const line of lines)if(line.startsWith('http://127.0.0.1:'))return line
  assert.fail('No loopback URL')
 }
 const runs=async url=>(await (await fetch(new URL('/v1/runs',url))).json()).runs
 const demo=await listen('demo')
 assert.equal((await runs(demo)).length,3)
 assert.equal((await fetch(demo,{headers:{Origin:'https://example.invalid'}})).status,403)
 await stop()
 const base=await listen('serve',...opts)
 assert.equal((await runs(base)).length,0)
 assert.ok([400,401,403].includes((await fetch(base+'v1/events',{method:'POST',body:'{}'})).status))
 await stop()
 const invoke=(...args)=>JSON.parse(execFileSync('python3',['-B',cli,'run',...opts,...args],{env,encoding:'utf8',stdio:'pipe'}))
 assert.throws(()=>invoke('start','--goal','test without opt-in'))
 const first=invoke('start','--skill','buildflow','--product','c','--goal','记录合成书架阅读进度')
 assert.equal(first.stage,0)
 assert.equal(first.reason,'review')
 assert.ok(first.delivery.pending>0)
 assert.equal(await listen('serve',...opts),base)
 for(let i=0;i<2;i++)assert.equal(invoke('flush-site',first.run).site,'delivered')
 assert.deepEqual((await runs(base)).map(r=>[r.project,r.run]),[['Bookshelf',first.run]])
 await stop()
 assert.equal((await runs(await listen('serve',...opts))).length,1)
})
