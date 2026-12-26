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
