import {seed} from '../server/standalone.mjs'
import {chromium} from 'playwright-core'
import {database} from '../server/sqlite.mjs'
import {listen} from '../server/local.mjs'
import {catchUp} from '../server/projection.mjs'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'

const folder=process.argv[2]||'docs/images'
mkdirSync(folder,{recursive:true})
const frozen=1771030045000
Date.now=()=>frozen
const db=database(':memory:')
seed(db)
while(!await catchUp(db,'primary')){}
const server=await listen(db)
const browser=await chromium.launch({channel:'chrome'})
try{
 for(const lang of ['en','zh-CN']){
  const page=await browser.newPage({viewport:{width:1440,height:880},locale:lang,timezoneId:'Asia/Shanghai',reducedMotion:'reduce'})
  await page.clock.setFixedTime(new Date(frozen))
  page.setDefaultTimeout(30000)
  await page.addInitScript(value=>{localStorage.setItem('buildflow.language',value);performance.now=()=>1000},lang)
  await page.goto('http://127.0.0.1:'+server.address().port+'/dev')
  await page.locator('[data-drill="s5"]').waitFor()
  await page.addStyleTag({content:'*,*::before,*::after{transition:none!important;animation:none!important}'})
  const shot=async name=>{
   await page.mouse.move(0,0)
   await page.evaluate(()=>document.fonts.ready)
   if(lang==='en'&&/\p{Script=Han}/u.test(await page.locator('main').innerText()))throw Error('Unexpected Chinese label: '+name)
   await page.screenshot({path:join(folder,name+'-'+lang+'.png'),animations:'disabled',fullPage:name==='detail'})
  }
  await shot('dashboard')
  await page.locator('nav button').nth(1).click()
  await shot('requests')
  await page.locator('.demand-entry').first().click()
  await page.locator('.bf-toggle').click()
  await page.locator('.bf-return').first().waitFor()
  await page.locator('.react-flow__node').nth(8).waitFor()
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  await shot('detail')
  await page.close()
 }
}finally{await browser.close();server.close();db.close()}
