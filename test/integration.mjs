// Run only against local services and isolated browser data.
import {execFileSync} from 'node:child_process'
for (const [program,...args] of [
 ['npm','run','build'],
 ['node','test/d1.mjs'],
 ['npm','run','test:browser'],
 ['python3','-IB','scripts/install-feishu.py','--check']
]) execFileSync(program,args,{stdio:'inherit'})
