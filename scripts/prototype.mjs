import {mkdirSync,writeFileSync} from 'node:fs'
import {demo} from '../server/pages.mjs'
mkdirSync('dist',{recursive:true})
writeFileSync('dist/BuildFlow-ReactFlow.html',demo)
console.log('dist/BuildFlow-ReactFlow.html')
