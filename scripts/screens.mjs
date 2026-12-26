import {seed} from '../server/standalone.mjs'
import {chromium} from 'playwright-core'
import {database} from '../server/sqlite.mjs'
import {listen} from '../server/local.mjs'
// Fix the clock on both sides of the loopback connection for reproducible samples.
const frozen=1771030045000
Date.now=()=>frozen
const db=database(':memory:'),server=await listen(db)
const browser=await chromium.launch({channel:'chrome'})
try{
seed(db)
const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',timezoneId:'Asia/Shanghai'})
await page.clock.setFixedTime(new Date(frozen))
page.setDefaultTimeout(15000)
await page.addInitScript(()=>{performance.now=()=>1000})
await page.goto('http://127.0.0.1:'+server.address().port)
const first=page.locator('.demand-entry').first()
await first.waitFor()
await page.addStyleTag({content:'*,*::before,*::after{transition:none!important;animation:none!important}'})
const shot=async n=>{await page.screenshot({path:process.argv[2]+'/'+n+'.png',animations:'disabled'})}
await page.evaluate(()=>document.fonts.ready)
await shot('list')
await first.click()
await page.locator('.bf-toggle').click()
await page.mouse.move(0,0)
await page.locator('.bf-return').first().waitFor()
await page.locator('.react-flow__node').first().waitFor()
await page.waitForTimeout(800)
if(await page.locator('.react-flow__node').count()!==9)throw Error('Expected nine stages')
await shot('graph')
await page.locator('.react-flow__node').filter({hasText:'编码实现'}).first().dispatchEvent('click')
await page.locator('dialog[open]').waitFor()
await page.locator('dialog[open]').getByText('第 2 轮',{exact:true}).first().waitFor()
await page.locator('dialog[open]').screenshot({path:process.argv[2]+'/node.png',animations:'disabled'})
}finally{await browser.close();server.close();db.close()}
