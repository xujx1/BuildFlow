import {chromium} from 'playwright-core'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {database} from '../server/sqlite.mjs'
import {listen} from '../server/local.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const tmp=mkdtempSync(join(tmpdir(),'buildflow-'))
const key=randomBytes(32).toString('hex')
const db=database(join(tmp,'db.sqlite'))
const server=await listen(db,0,key,[{title:'PRD',stage:1,url:'https://example.feishu.cn/docx/abcdefghijklmnop'}])
const base='http://127.0.0.1:'+server.address().port
let browser
try{
browser=await chromium.launch({channel:'chrome'})
const errors=[]
for(const width of [1366,390]){
 const page=await browser.newPage({viewport:{width,height:970}})
 page.setDefaultTimeout(3500)
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto(base)
 if(width===1366){
  await page.getByText('尚未收到 BuildFlow 技能上报的执行记录。').waitFor()
  const {stdout}=await promisify(execFile)('python3',['-B','-c',`
import sys,pathlib,os
sys.path.insert(0,"client")
from flow import Flow,sender
c=Flow(pathlib.Path(sys.argv[1]),'test-task',sender(dict(url=sys.argv[2],device_key=os.environ['TEST_KEY'])))
r=c.start('buildflow')
c.heartbeat(r)
c.stage(r,1,'skipped')
c.stage(r,3,'running')
c.stage(r,3,'failed',reason='test')
c.stage(r,3,'running',attempt=2)
c.stage(r,3,'waiting',attempt=2,reason='approval')
c.append(r,dict(kind='artifact',stage=3,attempt=2,doc='design',version=1,sync='verified',url='https://example.feishu.cn/docx/qwertyuiopasdfgh'))
assert c.flush(r)==0
print(r)
`,tmp,base],{env:{...process.env,TEST_KEY:key}})
  assert.match(stdout.trim(),/^[0-9a-f]{32}$/)
  await page.reload()
 }
 const node=page.locator('.react-flow__node-stage')
 await node.first().waitFor()
 assert.equal(await node.count(),9)
 await page.locator('.react-flow__edge').first().waitFor({state:'attached'})
 assert.equal(await page.locator('.react-flow__edge').count(),8)
 assert.match(await node.first().innerText(),/未采集/)
 assert.match(await node.nth(1).innerText(),/已跳过/)
 assert.equal(await node.nth(1).locator('.bf-doc').count(),1)
 if(width>1000){
  const bounds=()=>node.first().boundingBox()
  const box=await bounds()
  await page.mouse.move(box.x+50,box.y+32)
  await page.mouse.down()
  await page.mouse.move(box.x+72,box.y+58,{steps:8})
  await page.mouse.up()
  await page.waitForTimeout(100)
  assert((await bounds()).x>box.x+12)
  await page.getByRole('button',{name:'恢复节点布局'}).click()
  await page.waitForTimeout(300)
  assert(Math.abs((await bounds()).x-box.x)<3)
 }
 await node.nth(3).click()
 await page.locator('.rounds').waitFor()
 assert.match(await page.locator('#modal').innerText(),/等待授权/)
 await page.keyboard.press('Escape')
 const zoom=page.locator('.bf-ctrl span')
 const before=await zoom.innerText()
 await page.getByRole('button',{name:'放大',exact:true}).click()
 await page.waitForTimeout(240)
 assert.notEqual(await zoom.innerText(),before)
 await page.getByRole('button',{name:'展开大图',exact:true}).click()
 await page.locator('.bf-wide').waitFor()
 await page.keyboard.press('Escape')
 await page.locator('.bf-wide').waitFor({state:'detached'})
 await page.getByRole('button',{name:'列表',exact:true}).click()
 await page.locator('.step').first().waitFor()
 assert.equal(await page.locator('.step').count(),9)
 assert.equal(await page.locator('.step').first().getAttribute('aria-label'),'项目初始化 · 未采集')
 assert.equal(await page.locator('.step').nth(1).getAttribute('aria-label'),'需求澄清 · 已跳过')
 assert.equal(await page.evaluate(()=>document.body.scrollWidth),width)
 await page.locator('.step').nth(3).click()
 await page.locator('.rounds button').first().click()
 assert.match(await page.locator('#modal').innerText(),/测试未通过/)
 await page.keyboard.press('Escape')
 await page.locator('.hasdoc').first().click()
 assert.equal(await page.locator('.artifact').getAttribute('href'),'https://example.feishu.cn/docx/abcdefghijklmnop')
 await page.keyboard.press('Escape')
 await page.locator('.openTrace').first().click()
 await page.locator('.inspect').nth(3).click()
 assert.match(await page.locator('#modal').innerText(),/等待授权/)
 assert.equal(await page.locator('.artifact').getAttribute('href'),'https://example.feishu.cn/docx/qwertyuiopasdfgh')
 await page.keyboard.press('Escape')
 await page.locator('#query').fill('nothing')
 assert.equal(await page.locator('.step').count(),0)
 await page.goto(base+'/demo')
 await node.first().waitFor()
 await page.getByLabel('选择执行任务').selectOption({index:4})
 await page.locator('.bf-card.bf-failed').click()
 await page.locator('.rounds button').first().click()
 assert.match(await page.locator('#modal').innerText(),/首次验证/)
 await page.keyboard.press('Escape')
 await page.getByRole('button',{name:'列表',exact:true}).click()
 assert.equal(await page.locator('.step').count(),45)
 assert.equal(await page.locator('.library').count(),0)
 assert(!(await page.content()).includes('example.feishu.cn'))
 await page.close()
 console.log('PASS',width)
}
assert.deepEqual(errors,[])
}finally{await browser?.close();server.close();db.close();rmSync(tmp,{force:true,recursive:true})}
