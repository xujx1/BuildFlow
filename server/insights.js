let analysisOpen=false,reportStage='',reportLine=''
const percent=(part,total)=>total?Math.round(part*1000/total)/10+'% · '+part+'/'+total:'未采集'
const money=x=>x.cost==null?'未采集':'$'+(x.cost/1e6).toFixed(6)+(x.samples>x.priced?'（部分）':'')
const signed=e=>e?(e.accepted?'通过':'未通过')+' · '+e.score+' 分':'未签收'
const scoreReason={scope:'需求遗漏',design:'设计问题',implementation:'实现偏差',coverage:'测试遗漏',release:'发布问题',evidence:'新增证据',regression:'回归问题',clarification:'规则澄清',correction:'评分纠正'}
const qFacts=entries=>'<div class="facts qFacts">'+entries.map(([name,value])=>'<div><small>'+esc(name)+'</small><b>'+esc(value)+'</b></div>').join('')+'</div>'
function qualityStats(x){
 return qFacts([['首稿采纳率',percent(x.adopted,x.decided)],['用例执行率',percent(x.executed,x.cases.length)],
  ['首测通过',percent(x.firstPassed,x.firstExecuted)],['最终通过',percent(x.passed,x.executed)],['复测恢复',x.recovered+' 项'],['已登记验收点覆盖率',percent(x.covered,x.targets)],
  ['确认缺陷',x.defects.length?x.defects.length+' 项 · 修复 '+x.defects.filter(d=>d.resolved).length+' 项':'未登记'],
  ['已报费用 · USD',money(x)]])
}
function reportTable(names,rows){
 if(!rows.length)return '<p class="minor">暂无可核验的数据</p>'
 return '<div class="qScroll"><table><thead><tr>'+names.map(v=>'<th>'+v+'</th>').join('')+'</tr></thead><tbody>'+
  rows.map(line=>'<tr>'+line.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
}
const gradeText=n=>n==null?'—':n+' 分'
const scoreTable=items=>reportTable(['产物阶段','轮次','标准','自动','初评','复评变化','归因扣分','调整后'],items.map(i=>[
 full[i.stage],i.attempt,i.version==null?'未知':i.version?'v'+i.version:'备份',gradeText(i.auto),gradeText(i.original),
 i.changes.map(c=>(c.delta==null?'—':(c.delta>0?'+':'')+c.delta)+' · '+scoreReason[c.reason]).join(' / ')||'—',
 i.points?'−'+i.points:'—',gradeText(i.adjusted)]))
function qualitySummary(t){
 const x=quality(all.filter(r=>sameDemand(t,r))),thisRun=quality([t])
 const rates=[...new Set(all.filter(r=>sameDemand(t,r)).flatMap(r=>(r.signals||[]).filter(e=>e.estimateMicros!=null).map(e=>e.rateSource==='contract'?'合同价':'供应商报价')))]
 const closed=all.filter(r=>sameDemand(t,r)).every(r=>!active(r))
 return `<section class="qualitySummary"><h3>需求汇总</h3>
 ${qFacts([[closed?'需求总周期':'截至当前周期',duration(x.wallMs)],['执行区间去重',duration(x.activeMs)],['最新执行签收',signed(quality([all.find(r=>sameDemand(t,r))]).signoff)],['需求费用 · USD',money(x)]])}
 <details><summary>用量、评分与复测明细</summary>
 ${qFacts([['需求输入 Token',x.input?.toLocaleString('zh-CN')??'未采集'],['需求输出 Token',x.output?.toLocaleString('zh-CN')??'未采集'],
 ['有明细的执行',x.meteredRuns+' / '+x.runs],['费用回执',x.pricedRuns+' / '+x.runs+' 次 · '+x.priced+' / '+x.samples+' 条'],
 ['估算费用 · 另计',x.estimate==null?'无有效报价':'$'+(x.estimate/1e6).toFixed(6)+' · '+x.estimated+' 条 · '+rates.join('、')]])}
 <p class="minor">用量来源 · ${x.sources.map(s=>({host:'宿主通知',turn:'单轮回执'}[s]||'历史来源未记录')).join('、')||'未收到本轮用量'}。仅累计已报样本，缓存和推理子项不重复计算。实报与估算分开显示。</p>
 ${qualityStats(thisRun)}
 ${scoreTable(thisRun.items)}
 ${thisRun.defects.length?reportTable(['发现阶段','归因阶段','原因','扣分','修复耗时'],thisRun.defects.map(d=>[full[d.stage],full[d.sourceStage]+' · '+d.sourceAttempt,scoreReason[d.reason],d.points,d.resolved?duration(d.repairMs):'未解决'])):''}
 ${thisRun.cases.length?reportTable(['用例','验收点','阶段','最近结果','历次结果 · 按上报顺序'],thisRun.cases.map(c=>[c.ref.slice(0,8),c.requirement.slice(0,8),full[c.stage],{passed:'通过',failed:'失败',planned:'待测',skipped:'跳过'}[c.result],c.history.map(e=>stamp(e.occurred)+' '+({passed:'通过',failed:'失败',planned:'待测',skipped:'跳过'})[e.result]).join(' → ')])):''}
 ${thisRun.signoffs.length?reportTable(['人工签收时间','结论'],thisRun.signoffs.map(s=>[stamp(s.occurred),signed(s)])):''}
 <p class="minor">周期含各次执行间的间隔。去重时合并重叠区间。首测按曾实际执行的用例统计，最终通过率仅统计末次为通过或失败的用例。改分与缺陷扣分单列，保留原评审结论。</p></details></section>`
}
function reportChoice(label,list,value,variable){
 return `<select class="ctrl" aria-label="${label}" onchange="${variable}=this.value;applyFilters()">${list.map(([k,v])=>`<option value="${k}" ${value===k?'selected':''}>${v}</option>`).join('')}</select>`
}
function qualityReport(){
 const stage=reportStage===''?null:Number(reportStage)
 const rows=current.filter(r=>!reportLine||r.product===reportLine)
 const x=quality(rows,stage),days=new Map()
 for(const r of rows){
  if(stage!=null&&!r.stageStats?.[stage])continue
  const day=new Date(r.occurred).toLocaleDateString('sv-SE')
  if(!days.has(day))days.set(day,[])
  days.get(day).push(r)
 }
 const avg=nums=>nums.length?(nums.reduce((n,v)=>n+v,0)/nums.length).toFixed(1):'—'
 const trend=[...days].sort(([a],[b])=>b.localeCompare(a)).map(([day,runs])=>{
  const q=quality(runs,stage)
  const tokens=stage==null?runs.map(r=>r.tokens).filter(Number.isSafeInteger):
   runs.flatMap(r=>r.signals||[]).filter(e=>e.kind==='usage'&&e.stage===stage&&Number.isSafeInteger(e.inputTokens)).map(e=>e.inputTokens+e.outputTokens)
  return [day,runs.length,avg(q.items.map(i=>i.auto).filter(Number.isFinite)),avg(q.items.map(i=>i.adjusted).filter(Number.isFinite)),
   avg(q.signoffs.map(e=>e.score)),percent(q.passed,q.executed),tokens.length?tokens.reduce((a,b)=>a+b,0).toLocaleString('zh-CN'):'—',money(q)]
 })
 return `<section class="box spacer" id="qualityReport"><div class="line"><h2>质量趋势</h2><div class="flex">
 ${reportChoice('分析产品线',[['','全部产品线'],['b','B 端'],['c','C 端']],reportLine,'reportLine')}
 ${reportChoice('分析产物',[['','全部产物'],...full.map((s,i)=>[String(i),s])],reportStage,'reportStage')}</div></div>
 ${qualityStats(x)}<h3>按执行最近活动日汇总</h3>
 ${reportTable(['日期','执行','自动均分','调整后均分','签收均分','通过率','已报 Token','已报费用 · USD'],trend)}
 <p class="minor">首稿仅统计第一轮中明确接受或拒绝的产物。覆盖率按有执行结果的验收点计算，分母仅含已登记的验收点。用量与费用只累加已上报数据，未采集的值不参与均分。</p></section>`
}
function recordsPanel(){
 return `<div class="qSwitch"><button class="ctrl" onclick="analysisOpen=!analysisOpen;applyFilters()">${analysisOpen?'执行明细':'质量趋势'}</button></div>`+(analysisOpen?qualityReport():runTable())
}
