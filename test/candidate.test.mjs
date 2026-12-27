import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
const read=f=>readFileSync(f,'utf8')
const demo=async t=>{
 const p=spawn('python3',['-B','scripts/bf.py','demo'],{stdio:['ignore','pipe','inherit']})
 t.after(async()=>{if(p.exitCode===null){const exit=once(p,'exit');p.kill();await exit}})
 for await(const line of createInterface({input:p.stdout}))if(line.startsWith('http://127.0.0.1:'))return line
 assert.fail('Demo did not start')
}
test('MCP can read the three samples before any page has opened',async t=>{
 const url=await demo(t)
 const res=await fetch(new URL('/mcp',url),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'buildflow_dashboard',arguments:{recent:7}}})})
 const {result}=await res.json()
 assert.ok(!result.isError,'cold tool call needs a browser refresh')
 assert.equal(JSON.parse(result.content[0].text).total,3)
})
test('offline launcher opens dashboard, preserves language, selection and keyboard return',async t=>{
 const url=await demo(t)
 assert.equal(new URL(url).pathname,'/dev')
 const browser=await chromium.launch({channel:'chrome'})
 t.after(()=>browser.close())
 for(const width of [1366,390,320]){
  const p=await browser.newPage({viewport:{width,height:900}})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(25000)
  await p.goto(url)
  const check=async name=>{
   await p.getByRole('heading',{name,exact:true}).first().waitFor()
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflow '+width)
  }
  await check('Dashboard')
  await p.locator('[data-drill="s5"]').waitFor()
  assert.equal(await p.locator('html').getAttribute('lang'),'en')
  assert.doesNotMatch(await p.locator('main').innerText(),/\p{Script=Han}/u)
  await p.locator('[data-drill="s5"]').press('Enter')
  await check('Requests')
  await p.getByRole('button',{name:'简体中文'}).click()
  await check('需求列表')
  const rows=p.locator('.demand-entry')
  await rows.first().waitFor()
  assert.equal(await rows.count(),1)
  await rows.first().press('Enter')
  await check('书架 · 阅读进度同步')
  await p.getByRole('button',{name:'English',exact:true}).click()
  await p.locator('.bf-toggle').waitFor()
  assert.equal(await p.locator('.react-flow__node').count(),9)
  assert.doesNotMatch(await p.locator('main').innerText(),/\p{Script=Han}/u)
  await p.locator('.demand-back').click()
  await check('Requests')
  await p.locator('.demand-entry:focus').waitFor()
  assert.equal(await rows.count(),1)
  await p.reload()
  await rows.first().waitFor()
  assert.equal(await rows.count(),1)
  await p.locator('.board-selection').click()
  assert.equal(await rows.count(),3)
  await p.getByRole('button',{name:'Knowledge',exact:true}).click()
  await check('Knowledge')
  assert.doesNotMatch(await p.locator('main').innerText(),/\p{Script=Han}/u)
  assert.deepEqual(errors,[])
  await p.close()
 }
})
test('both languages ship their own screenshots and runnable browser checks',()=>{
 const files=new Set(read('distribution/source-files.txt').trim().split('\n'))
 for(const f of ['test/board.test.mjs','test/board-sync.test.mjs','test/board-browser.mjs','test/candidate.test.mjs','README.zh-CN.md'])assert.ok(files.has(f),f)
 const assets=new Set()
 for(const f of ['README.md','README.zh-CN.md']){
  const images=[...read(f).matchAll(/!\[[^\]]*\]\((docs\/images\/[^)]+\.png)\)/g)].map(m=>m[1])
  assert.ok(images.length>=3)
  for(const path of images){assert.ok(files.has(path)&&existsSync(path),path);assets.add(path)}
 }
 assert.ok(assets.size>=6)
 const pkg=JSON.parse(read('package.json'))
 assert.match(pkg.scripts['test:browser'],/board-browser/)
 assert.equal(pkg.version,'2.0.0-rc.3')
 assert.equal(JSON.parse(read('plugins/buildflow/.codex-plugin/plugin.json')).version,pkg.version)
})
test('equivalent English evidence is graded and duplicate evidence is rejected',()=>{
 execFileSync('python3',['-B','-c',`
import sys
sys.path.insert(0,'client')
from artifact_quality import evaluate
for stage,labels,zh in [(3,['Requirements mapping','Storage','Permissions','Rollback'],'需求映射'),(4,['Success','Failure','Unauthorized access','Recovery'],'成功'),(6,['Verification scope','Verification results'],'验证范围')]:
 text='\\n'.join('## '+label+'\\nEvidence for '+label for label in labels)
 def grade(body):return evaluate(stage,dict(text=body,test=0,review='Checked implementation paths'))['passed']
 assert grade(text),labels
 assert not grade(text+'\\n## '+zh+'\\nDuplicate section')
 assert not grade(text.split('## '+labels[-1])[0])
`])
})
test('rejected deliveries cannot be archived',()=>{
 execFileSync('python3',['-B','-m','unittest','test.test_engine.Acceptance.test_rejected_delivery_cannot_be_archived'],{stdio:'inherit'})
})
