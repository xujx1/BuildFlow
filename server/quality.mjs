// One item is a stage submission within one device/run. Corrections never edit the submitted score.
export function quality(rows,stage=null){
 const samples=[],items=new Map(),defects=new Map(),cases=new Map(),targets=new Set(),covered=new Set()
 const signoffs=[],intervals=[],metered=new Set(),pricedRuns=new Set(),sources=new Set()
 const inScope=e=>stage==null||stage===e.stage
 for(const r of rows){
  if(Number.isSafeInteger(r.elapsedMs)&&r.elapsedMs>=0&&Number.isSafeInteger(r.started))
   intervals.push([r.started,r.started+r.elapsedMs])
  const base=[r.project,r.device,r.run].join('/')
  const item=(stage,attempt)=>{
   const key=base+'/'+stage+'/'+attempt
   if(!items.has(key))items.set(key,{run:r.run,device:r.device,stage,attempt,changes:[],points:0})
   return items.get(key)
  }
  for(const e of [...(r.signals||[])].sort((a,b)=>(a.seq??0)-(b.seq??0))){
   const ref=base+'/'+e.ref
   if(e.kind==='usage'&&inScope(e)){
    samples.push(e)
    if(Number.isSafeInteger(e.inputTokens)&&Number.isSafeInteger(e.outputTokens))metered.add(base)
    if(Number.isSafeInteger(e.costMicros))pricedRuns.add(base)
    sources.add(e.usageSource||'unknown')
   }
   if(e.kind==='stage'){
    const entry=item(e.stage,e.attempt)
    if(e.quality!=null)entry.auto=e.quality
    if(e.reviewerScore!=null&&entry.original==null)entry.original=entry.review=e.reviewerScore
    if(e.decision)entry.decision=e.decision
    if(e.stage===7){
     if(e.state==='waiting'&&e.reasonCode==='approval')entry.waitAt??=e.occurred
     if(['running','skipped'].includes(e.state)&&entry.waitAt!=null&&!r.clockError&&!r.missing&&e.occurred>=entry.waitAt)
      entry.decisionMs??=e.occurred-entry.waitAt
     if(e.state==='skipped')entry.skipReason=e.skipReason||'unknown'
    }
    entry.version=e.rubricVersion
    entry.occurred=e.occurred
   }
   if(['case','signoff'].includes(e.metric)&&e.requirementVersion<r.requirementVersion)continue
   if(e.metric==='signoff'&&inScope(e))signoffs.push(e)
   if(e.metric==='case'&&inScope(e)){
    const key=[ref,e.requirementVersion??r.requirementVersion,e.requirement].join('/')
    const history=cases.get(key)?.history||[]
    history.push(e)
    cases.set(key,{...e,target:base+'/'+e.requirement,history})
   }
   if(e.metric==='defect'){
    defects.set(ref,{...e,run:r.run})
    item(e.sourceStage,e.sourceAttempt).points+=e.points
   }
   if(e.metric==='resolved'&&defects.has(ref)){
    const d=defects.get(ref)
    d.resolved=true
    if(e.occurred>=d.occurred)d.repairMs=e.occurred-d.occurred
   }
   if(e.metric==='rescore'){
    const a=item(e.stage,e.attempt)
    a.changes.push({...e,delta:a.review==null?null:e.score-a.review})
    a.review=e.score
   }
  }
 }
 let activeMs=null,wallMs=null
 if(intervals.length&&intervals.length===rows.length){
  intervals.sort((a,b)=>a[0]-b[0])
  let end=intervals[0][0]
  activeMs=0
  for(const [start,finish] of intervals){
   activeMs+=Math.max(0,finish-Math.max(start,end))
   end=Math.max(end,finish)
  }
  wallMs=end-intervals[0][0]
 }
 const entries=[...items.values()].filter(inScope)
 const first=entries.filter(e=>e.attempt===1&&['accepted','rejected'].includes(e.decision))
 for(const e of entries)e.adjusted=e.review==null?null:Math.max(0,e.review-e.points)
 const executed=[...cases.values()].filter(c=>['passed','failed'].includes(c.result))
 for(const c of cases.values())targets.add(c.target)
 for(const c of executed)covered.add(c.target)
 let firstExecuted=0,firstPassed=0,recovered=0
 for(const c of cases.values()){
  const first=c.history.find(e=>['passed','failed'].includes(e.result))
  if(first)firstExecuted++
  if(first?.result==='passed')firstPassed++
  if(c.result==='passed'&&c.history.some(e=>e.result==='failed'))recovered++
 }
 const total=k=>{
  const subset=samples.filter(e=>Number.isSafeInteger(e[k]))
  return subset.length?subset.reduce((sum,e)=>sum+e[k],0):null
 }
 const priced=samples.filter(e=>Number.isSafeInteger(e.costMicros))
 return {wallMs,activeMs,firstExecuted,firstPassed,recovered,input:total('inputTokens'),output:total('outputTokens'),
  estimate:total('estimateMicros'),estimated:samples.filter(e=>Number.isSafeInteger(e.estimateMicros)).length,
  meteredRuns:metered.size,pricedRuns:pricedRuns.size,runs:rows.length,sources:[...sources],items:entries,defects:[...defects.values()].filter(e=>inScope(e)||stage===e.sourceStage),
  cases:[...cases.values()],executed:executed.length,passed:executed.filter(c=>c.result==='passed').length,
  covered:covered.size,targets:targets.size,decided:first.length,adopted:first.filter(e=>e.decision==='accepted').length,
  cost:priced.length?priced.reduce((sum,e)=>sum+e.costMicros,0):null,priced:priced.length,samples:samples.length,
  signoffs,signoff:signoffs.sort((a,b)=>a.occurred-b.occurred).at(-1)}
}
