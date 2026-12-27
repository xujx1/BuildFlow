import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {spawn,execFileSync} from 'node:child_process'
import {statSync,mkdtempSync,mkdirSync,readdirSync,rmSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const version=JSON.parse(readFileSync('package.json')).version
const folder=resolve('candidates',version)
const home=mkdtempSync(join(tmpdir(),'bf-accept-'))
const codex=join(home,'.codex')
const env={HOME:home,CODEX_HOME:codex,PATH:process.env.PATH,LANG:'en_US.UTF-8'}
const cmd=(cwd,file,...args)=>execFileSync(file,args,{env,cwd,encoding:'utf8',timeout:90000})
mkdirSync(codex)
try{
 cmd(folder,'shasum','-a','256','-c','SHA256SUMS')
 function extract(suffix){
  const dir=join(home,suffix||'full')
  mkdirSync(dir)
  cmd(dir,'unzip','-q',join(folder,'BuildFlow-'+version+suffix+'.zip'))
  return join(dir,'BuildFlow')
 }
 const full=extract(''),plug=extract('-plugin'),src=extract('-source')
 for(const dir of [full,plug,src]){
  for(const [name,lang] of [['README.md','en'],['README.zh-CN.md','zh-CN']]){
   const doc=readFileSync(join(dir,name),'utf8')
   const images=Array.from(doc.matchAll(/!\[[^\]]*\]\((docs\/images\/[\w-]+\.png)\)/g),m=>m[1])
   assert.deepEqual(images,['detail','dashboard','requests'].map(k=>'docs/images/'+k+'-'+lang+'.png'))
   for(const path of images)assert.deepEqual(readFileSync(join(dir,path)),readFileSync(path))
  }
 }
 const members=dir=>cmd(dir,'find','.','-type','f').trim().split('\n').map(p=>p.slice(2)).sort()
 const pluginFiles=members(plug)
 assert.deepEqual(members(full),[...pluginFiles,'index.html','CHANGELOG.md','CONTRIBUTING.md'].sort())
 for(const path of pluginFiles)assert.deepEqual(readFileSync(join(plug,path)),readFileSync(join(full,path)),path)
 const source=readFileSync('distribution/source-files.txt','utf8').trim().split('\n')
 assert.deepEqual(cmd(src,'find','.','-type','f').trim().split('\n').map(p=>p.slice(2)).sort(),source.sort())
 for(const key of source) assert.deepEqual(readFileSync(join(src,key)),readFileSync(key),key)
 cmd(src,'python3','-B','-c',`
import sys,os,pathlib
sys.path.insert(0,'scripts')
import release
f=pathlib.Path('negative-input.md')
f.symlink_to('LICENSE')
for value in [None, 'sk-'+'lf-'+'Z'*36, 'https://'+'owner.'+'chatgpt.site', '/Use'+'rs/test/private']:
 if value:
  f.unlink()
  f.write_text(value)
 try:release.read('negative-input.md')
 except ValueError:continue
 raise AssertionError('unsafe input accepted')
f.unlink()
`)
 console.log('PASS checksums, exact source list and rejected inputs')
 const cli=(...a)=>cmd(plug,'codex','plugin',...a)
 const plugin='buildflow@buildflow-labs'
 cli('marketplace','add','.')
 cli('add',plugin)
 assert.match(cli('list'),/installed, enabled/)
 const cache=join(codex,'plugins/cache/buildflow-labs/buildflow',version)
 assert.deepEqual(readdirSync(join(cache,'skills')),['buildflow'])
 const runtime=join(cache,'runtime')
 assert.ok(existsSync(join(runtime,'node_modules/playwright-core/LICENSE')))
 const smoke=resolve('test/release.test.mjs')
 for(const dir of [runtime,full]){
  assert.match(cmd(dir,'python3','scripts/bf.py','doctor'),/SQLite ready/)
  assert.match(cmd(dir,'node','--test',smoke),/pass 1/)
 }
 // Use a persistent sample project to check preservation through removal.
 const project=join(home,'sample')
 mkdirSync(project)
 env.CODEX_THREAD_ID='synthetic-plugin-install'
 const args=['scripts/bf.py','serve','--root',project,'--project','Sample']
 const child=spawn('python3',args,{cwd:runtime,env,stdio:['ignore','pipe','inherit']})
 try{
  const url=await new Promise((ok,fail)=>{
   const timer=setTimeout(()=>fail(Error('No local server')),15000)
   child.stdout.once('data',s=>{clearTimeout(timer);ok(s.toString().trim())})
   child.once('error',fail)
  })
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/)
  const data=JSON.parse(cmd(runtime,'python3','scripts/bf.py','run',...args.slice(2),'start','--skill','buildflow','--goal','验证阅读清单保存进度','--product','b'))
  assert.equal(data.reason,'review')
  assert.equal(data.product,'b')
  const rows=(await (await fetch(url+'v1/runs')).json()).runs
  assert.deepEqual(rows.map(r=>r.run),[data.run])
 }finally{child.kill();await once(child,'close')}
 const profile=join(home,'.buildflow-local')
 const saved=join(profile,readdirSync(profile)[0])
 for(const file of [saved,join(saved,'key'),join(saved,'server.sqlite')]) assert.equal(statSync(file).mode & 0o077,0)
 const conf=join(codex,'config.toml')
 writeFileSync(conf,readFileSync(conf,'utf8').replace('enabled = true','enabled = false'))
 assert.match(cli('list'),/installed, disabled/)
 cli('remove',plugin)
 cli('marketplace','remove','buildflow-labs')
 assert.ok(!existsSync(cache))
 assert.equal(cmd(full,'node','--input-type=module','-e',`
 import {DatabaseSync} from 'node:sqlite'
 console.log(new DatabaseSync(process.argv[1],{readOnly:true}).prepare('SELECT COUNT(DISTINCT run) AS n FROM events').get().n)
 `,join(saved,'server.sqlite')).trim(),'1')
 console.log('PASS local marketplace, real installed runtime B/C, explicit opt-in, retained history')
 const b=await chromium.launch({channel:'chrome'})
try{
for(const width of [1360,375]){
const p=await b.newPage({offline:true,viewport:{width,height:850}})
p.setDefaultTimeout(30000)
await p.goto(pathToFileURL(join(full,'index.html')).href)
assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
assert.equal(await p.locator('html').getAttribute('lang'),'en')
await p.getByText('Try locally',{exact:true}).click()
await p.getByText('简体中文',{exact:true}).click()
assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
await p.getByText('安装插件',{exact:true}).click()
assert.match(await p.innerText('pre'),/codex plugin/)
for(const label of ['需求看板','需求列表','节点画布']){
 await p.getByText(label,{exact:true}).click()
 await p.locator('#zoom').focus()
 await p.keyboard.press('Enter')
 assert(await p.isVisible('dialog'))
 await p.locator('dialog img').evaluate(el=>el.decode())
 await p.keyboard.press('Escape')
 assert(await p.isHidden('dialog'))
}
await p.getByText('本机试用',{exact:true}).click()
assert.match(await p.innerText('pre'),/demo/)
await p.click('summary')
assert(await p.isVisible('details p'))
console.log(width,'pass')
}}finally{await b.close()}

}finally{rmSync(home,{recursive:true,force:true})}
