import {chromium} from 'playwright-core'
import {seed} from '../server/standalone.mjs'
import {listen} from '../server/local.mjs'
import {database} from '../server/sqlite.mjs'
import assert from 'node:assert/strict'
const db=database(':memory:');seed(db)
const server=await listen(db),b=await chromium.launch({channel:'chrome'})
try{
 for(const width of [320,390,768,1366]){
  const page=await b.newPage({viewport:{width,height:900}})
  page.setDefaultTimeout(20000)
  await page.goto('http://127.0.0.1:'+server.address().port+'/')
  const link=page.getByRole('link',{name:'Dashboard'})
  assert.ok(await link.isVisible(),'Dashboard link hidden at '+width)
  const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width)
  await fit()
  await link.click()
  await page.locator('[data-drill="s5"]').waitFor()
  await fit()
  await page.locator('#query').fill('Bookshelf')
  assert.equal(await page.locator('[data-drill=""] b').innerText(),'1')
  await page.getByRole('button',{name:'Requests',exact:true}).click()
  assert.equal(await page.locator('.demand-entry').count(),1)
  await fit()
  await page.locator('.demand-entry').first().click()
  await page.locator('.bf-toggle').click()
  await fit()
  await page.getByRole('button',{name:'简体中文'}).click()
  await page.locator('html[lang="zh-CN"] .bf-toggle').waitFor()
  assert.equal(await page.locator('.bf-toggle').getAttribute('aria-expanded'),'true')
  assert.equal(await page.locator('.language:focus').count(),1)
  await fit()
  await page.close()
  console.log('PASS dashboard reachable, localized search and detail',width)
 }
}finally{await b.close();server.close();db.close()}
