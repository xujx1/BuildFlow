let analysisOpen=false,reportStage='',reportLine=''
const percent=(part,total)=>total?Math.round(part*1000/total)/10+'% · '+part+'/'+total:L('未采集','No data')
const money=x=>x.cost==null?L('未采集','No data'):'$'+(x.cost/1e6).toFixed(6)+(x.samples>x.priced?L('（部分）',' (partial)'):'')
const signed=e=>e?(e.accepted?L('通过','Passed'):L('未通过','Failed'))+' · '+e.score+L(' 分',' pts'):L('未签收','Unsigned')
const scoreReason={scope:L('需求遗漏','Missing scope'),design:L('设计问题','Design issue'),implementation:L('实现偏差','Implementation issue'),coverage:L('测试遗漏','Missing tests'),release:L('发布问题','Release issue'),evidence:L('新增证据','New evidence'),regression:L('回归问题','Regression'),clarification:L('规则澄清','Clarification'),correction:L('评分纠正','Correction')}
const qFacts=entries=>'<div class="facts qFacts">'+entries.map(([name,value])=>'<div><small>'+esc(name)+'</small><b>'+esc(value)+'</b></div>').join('')+'</div>'
function qualityStats(x){
 return qFacts([[L('首稿采纳率','First draft acceptance'),percent(x.adopted,x.decided)],[L('用例执行率','Case execution'),percent(x.executed,x.cases.length)],
  [L('首测通过','First pass'),percent(x.firstPassed,x.firstExecuted)],[L('最终通过','Final pass'),percent(x.passed,x.executed)],[L('复测恢复','Recovered'),x.recovered+L(' 项',' items')],[L('已登记验收点覆盖率','Acceptance coverage'),percent(x.covered,x.targets)],
  [L('确认缺陷','Confirmed defects'),x.defects.length?x.defects.length+L(' 项 · 修复 ',' items · Fixed ')+x.defects.filter(d=>d.resolved).length+L(' 项',' items'):L('未登记','None reported')],
  [L('已报费用 · USD','Reported cost · USD'),money(x)]])
}
function reportTable(names,rows){
 if(!rows.length)return `<p class="minor">${L("暂无可核验的数据","No verified data yet")}</p>`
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
 return `<section class="box spacer" id="qualityReport"><div class="line"><h2>${L("质量趋势","Quality trends")}</h2><div class="flex">
 ${reportChoice(L('分析产品线','Filter audience'),[['',L('全部产品线','All audiences')],['b',L('B 端','B ')],['c',L('C 端','C ')]],reportLine,'reportLine')}
 ${reportChoice(L('分析产物','Filter artifact'),[['',L('全部产物','All artifacts')],...full.map((s,i)=>[String(i),s])],reportStage,'reportStage')}</div></div>
 ${qualityStats(x)}<h3>${L("按执行最近活动日汇总","By last activity date")}</h3>
 ${reportTable([L('日期','Date'),L('执行','Runs'),L('自动均分','Avg. auto score'),L('调整后均分','Adjusted average'),L('签收均分','Avg. sign-off'),L('通过率','Pass rate'),L('已报 Token','Reported Token'),L('已报费用 · USD','Reported cost · USD')],trend)}
 <p class="minor">${L("首稿仅统计第一轮中明确接受或拒绝的产物。覆盖率按有执行结果的验收点计算，分母仅含已登记的验收点。用量与费用只累加已上报数据，未采集的值不参与均分。","First drafts count only explicit decisions in round one. Coverage uses registered criteria with results. Usage and cost include reported values only. Missing scores are excluded.")}</p></section>`
}
function qualityPanel(){
 return `<div class="qSwitch"><button class="ctrl" onclick="analysisOpen=!analysisOpen;applyFilters()">${analysisOpen?L('收起质量趋势','Hide quality trends'):L('质量趋势','Quality trends')}</button></div>`+(analysisOpen?qualityReport():'')
}
