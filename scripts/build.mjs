import {readFileSync,writeFileSync,mkdirSync,cpSync,existsSync} from 'node:fs'
import {demo,live} from '../server/pages.mjs'
const source=readFileSync('server/projection.mjs','utf8').replace(/^export /gm,'')+'\n'+readFileSync('server/api.mjs','utf8').replace(/^import .*$/gm,'')+'\n'+readFileSync('server/worker.mjs','utf8').replace(/^import .*$/gm,'')
const bundle='const demo='+JSON.stringify(demo)+', live='+JSON.stringify(live)+';\n'+source
if(/sk-lf-|pk-lf-|my\.feishu\.cn\/docx|\/Users\/|github_pat_|ghp_/.test(bundle))throw Error('Private data in bundle')
mkdirSync('dist/server',{recursive:true})
mkdirSync('dist/.openai',{recursive:true})
writeFileSync('dist/server/index.js',bundle)
if(existsSync('.openai/hosting.json'))cpSync('.openai/hosting.json','dist/.openai/hosting.json')
cpSync('drizzle','dist/.openai/drizzle',{recursive:true})
