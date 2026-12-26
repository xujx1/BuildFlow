import {test} from 'node:test'
import assert from 'node:assert/strict'
import {quality} from '../server/quality.mjs'

test('first pass uses the initially executed set even when a later case is skipped',()=>{
 const signals=['passed','skipped','passed','planned'].map((result,i)=>({
  metric:'case',ref:['one','one','two','three'][i],requirement:'A',result,seq:i+1
 }))
 const q=quality([{run:'one',signals}])
 assert.equal(q.firstPassed,2)
 assert.equal(q.firstExecuted,2)
 assert.equal(q.executed,1)
 assert.equal(q.passed,1)
})
