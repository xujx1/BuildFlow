// Render a self-contained HTML document supplied over stdin. No browser profile or filesystem URL.
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
const require = createRequire(import.meta.url)
const root = process.env.BUILDFLOW_PLAYWRIGHT_ROOT
const {chromium} = require(root ? require.resolve('playwright-core',{paths:[resolve(root)]}) : 'playwright-core')
const html = readFileSync(0,'utf8')
const browser = await chromium.launch({
  ...(process.env.BF_CHROME ? {executablePath:process.env.BF_CHROME} : {channel:'chrome'}),
  args:['--disable-background-networking','--disable-sync','--no-first-run']
})
try {
  const ctx = await browser.newContext({viewport:{width:1360,height:900},offline:true,
    serviceWorkers:'block',acceptDownloads:false,locale:'zh-CN',reducedMotion:'reduce'})
  await ctx.route('**/*', r=>r.abort())
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror',()=>errors.push('script'))
  await page.setContent(html,{timeout:12000})
  await page.evaluate(()=>document.fonts.ready)
  if (errors.length || !await page.locator('body').innerText() && !await page.locator('canvas,svg').count())
    throw new Error('Offline prototype cannot render')
  process.stdout.write(await page.screenshot({type:'png',animations:'disabled', timeout:10000}))
} finally {
  await browser.close()
}
