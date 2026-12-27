const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const stamp=n=>n?new Date(n).toLocaleString(document.documentElement.lang,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):L('未知','Unknown')
const measured=ms=>Number.isFinite(ms)&&ms>=0
const duration=ms=>!measured(ms)?L('未知','Unknown'):ms<1000?ms+' ms':Math.floor(ms/3600000)+':'+[Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>('0'+n).slice(-2)).join(':')
const active=t=>['running','waiting'].includes(t.state)&&measured(t.asOf)
const clockStart=t=>active(t)&&measured(t.elapsedMs)?t.asOf-t.elapsedMs:null
// Anchor the live counters to the server's snapshot, independent of the device's wall clock.
let clockOffset=0,snapshot=''
const clockValue=(ms,start)=>duration(start==null?ms:Math.floor(clockOffset+performance.now()-start))
const elapsed=(ms,start)=>start==null?duration(ms):`<span data-start-ms="${start}">${clockValue(ms,start)}</span>`
function tick(){
 if(document.hidden)return
 const now=clockOffset+performance.now()
 for(const node of document.querySelectorAll('[data-start-ms]')){
  const value=duration(Math.floor(now-Number(node.dataset.startMs)))
  if(node.textContent!==value)node.textContent=value
 }
}
function linkFor(t,name){
 const isTrace=name==='Trace',url=isTrace?t.traceUrl:t.sessionUrl,id=isTrace?t.traceId:t.sessionId
 const path=/^https:\/\/jp\.cloud\.langfuse\.com\/project\/[\w-]{1,80}\/(traces|sessions)\/(bf-[0-9a-f]{32}|[0-9a-f]{32})$/.exec(url)
 return path&&path[1]===name.toLowerCase()+'s'&&path[2]===id?url:null
}
const labels={running:L('执行中','Running'),waiting:L('等待中','Waiting'),done:L('阶段完成','Stage complete'),failed:L('异常','Failed'),skipped:L('已跳过','Skipped'),completed:L('已完成','Completed'),superseded:L('需求修订','Revised'),unknown:L('未采集','No data'),evidence:L('有历史资料','History'),idle:L('未开始','Not started'),stale:L('待重新确认','Confirm again')}
const pal={running:0,waiting:1,done:2,failed:3,skipped:4,completed:2,superseded:4,unknown:5,evidence:0,idle:5,stale:1}
const reasons={approval:L('等待授权','Awaiting permission'),requirements:L('需求待确认','Review requirements'),prototype:L('原型待确认','Review prototype'),test:L('测试未通过','Tests failed'),build:L('构建异常','Build failed'),timeout:L('执行超时','Timed out'),deployment:L('部署异常','Deployment failed'),interrupted:L('执行中断','Interrupted'),review:L('待复核','Review pending'),rejected:L('用户未通过','Rejected'),revision:L('需求修订','Revised'),dependency:L('依赖不可用','Dependency unavailable')}
const docs={prd:L('需求文档','Requirements'),prototype:L('交互原型','Prototype'),design:L('技术方案','Technical design'),report:L('阶段报告','Stage report'),review:L('评审记录','Review notes'),release:L('发布记录','Release notes'),test:L('测试报告','Test report'),notes:L('项目记录','Project notes'),spec:L('产品规格','Specification'),code:L('编码记录','Implementation notes')}
function statusLabel(state,data={}){
 const code=data.reasonCode
 if(state==='waiting'){
  if(code==='review')return L('待复核','Review pending')
  if(code==='interrupted')return L('已暂停','Paused')
  if(code==='approval'&&data.stage===7)return L('待授权','Needs approval')
  if(['requirements','prototype','approval'].includes(code))return L('待确认','Needs review')
 }
 if(state==='failed'){
  if(code==='rejected')return L('用户未通过','Rejected')
  if(code==='review')return data.reviewerPassed===false?L('评审未通过','Review failed'):L('未通过','Failed')
 }
 return labels[state]||labels.unknown
}
function reason(e){
 if(e.state==='superseded'||e.state==='failed'&&e.reasonCode==='review')return statusLabel(e.state,e)
 if(e.state==='waiting'&&e.reasonCode==='approval')return {1:L('需求待确认','Review requirements'),2:L('原型待确认','Review prototype'),7:L('发布待授权','Release approval')}[e.stage]||L('等待授权','Awaiting permission')
 return reasons[e.reasonCode]||statusLabel(e.state,e)
}
const statsFor=(t,i)=>t.stageStats?.[i]??(i===t.stage?t:{})
const badge=(s,data)=>`<span class="pill" ${paint(pal[s]??5)}><i class="dot"></i>${statusLabel(s,data)}</span>`
const blank=t=>`<div class="empty">${t}</div>`
const devBoard=location.pathname==='/dev'
const filters={drill:'',stage:'',demand:'',demandKey:'',state:'',range:'',query:''}
let selectedProject=new URL(location.href).searchParams.has('run')?history.state?.listProject||'':new URL(location.href).searchParams.get('project')||'',projects=[],knowledge=[],knowledgeQuery=history.state?.knowledgeQuery||'',lineOfBusiness=history.state?.lineOfBusiness||''
const scoped=(url,project=selectedProject)=>url+(url.includes('?')?'&':'?')+'project='+encodeURIComponent(project)
let all=[],materials=[],tab=0,loaded=false,failed=false,busy=false,lastUpdate=0,current=[],detailRequest=0
const get=async url=>{let r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(r.status);return r.json()}
async function pages(url,key,project=selectedProject){
 url=scoped(url,project)
 const out=[]
 for(let cursor=0;cursor!=null;){
  const r=await get(url+'&limit=200&cursor='+cursor);out.push(...r[key]);cursor=r.next
 }
 return out
}
const tabNames=[devBoard?L('需求看板','Dashboard'):L('执行概览','Overview'),L('需求列表','Requests'),L('项目知识库','Knowledge')]
const views=['overview','list','knowledge']
function routeTab(){
 const view=params().get('view')
 if(devBoard&&(atDetail()||view==='list'))return 1
 return view==='knowledge'?2:0
}
function topBar(){
 const restoreFocus=history.state?.focusLanguage||document.activeElement?.matches('.language')
 $('bar').innerHTML=`<div class="flex"><button class="logo" onclick="go(0,{clear:true})"><!--BRAND--></button><nav>${(devBoard?[0,1,2]:[0,2]).map(i=>`<button class="navbtn ${tab===i?'active':''}" ${tab===i?'aria-current="page"':''} onclick="go(${i})">${I(['grid','list','book'][i])}${tabNames[i]}</button>`).join('')}</nav></div><div class="flex">${languageButton}<a class="board-link" href="${devBoard?'/':'/dev'}">${devBoard?L('执行概览','Overview'):L('需求看板','Dashboard')}</a><a class="demo" href="/demo">${L("交互原型","Prototype")}</a><span class="avatar">${I('monitor')}</span></div>`
 if(restoreFocus){
  document.querySelector('.language').focus({preventScroll:true})
  if(history.state?.focusLanguage)history.replaceState({...history.state,focusLanguage:false},'',location.href)
 }
}
const option=(k,label,opts)=>`<select class="ctrl" data-filter="${k}" aria-label="${label}" onchange="filters.${k}=this.value;render();document.querySelector('[data-filter=${k}]')?.focus()"><option value="">${label}</option>${opts.map(([v,t])=>`<option value="${esc(v)}" ${filters[k]===v?'selected':''}>${esc(t)}</option>`).join('')}</select>`
const sameDemand=(a,b)=>demandKey(a)===demandKey(b)
// The offline seed owns these reserved sample IDs. Never translate a user's title.
const sampleNames=[['书架 · 阅读进度同步','Bookshelf · Reading progress sync'],['旅行手账 · 离线地图','Travel journal · Offline maps'],['日程 · 周末提醒','Calendar · Weekend reminders']]
function sampleTitle(t){
 if(t.project!=='Playground'||t.device!=='Sample'||!/^sample[0-2]$/.test(t.run))return
 const i=Number(t.run.at(-1))
 if(t.sessionId==='bf-'+String(i+1).repeat(32)&&t.sessionTitle===sampleNames[i][0])return sampleNames[i][1]
}
const heading=t=>(!chinese&&sampleTitle(t))||t.sessionTitle||(t.sessionId?L('需求 ','Request ')+t.sessionId.slice(3,11):t.project+' · '+t.run.slice(0,8))
const params=()=>new URLSearchParams(location.search)
const atDetail=()=>params().has('run')
const detailURL=t=>location.pathname+'?'+new URLSearchParams({project:t.project,device:t.device,run:t.run})
function listURL(i){
 const query=new URLSearchParams({...(selectedProject?{project:selectedProject}:{}),...(i?{view:views[i]}:{})})
 return location.pathname+(query.size?'?'+query:'')
}
function remember(){
 history.replaceState({...history.state,filters:{...filters},scroll:scrollY,tab,knowledgeQuery,lineOfBusiness},'',location.href)
}
function clearView(){
 ++detailRequest
 if($('modal').open)$('modal').close()
 focusRun=null;events=[]
}
function focusTitle(){
 const title=document.querySelector('main h1')
 if(title){title.tabIndex=-1;title.focus({preventScroll:true})}
}
function route(){
 clearView()
 const p=params()
 const project=atDetail()?history.state?.listProject||'':p.get('project')||''
 if(project!==selectedProject){
  if(!devBoard||failed){location.reload();return}
  selectedProject=project
 }
 tab=routeTab()
 Object.assign(filters,history.state?.filters||{})
 render()
 window.scrollTo(0,history.state?.scroll||0)
 const row=Array.from(document.querySelectorAll('.demand-entry')).find(a=>a.getAttribute('href')===history.state?.focusRow)
 if(row)row.focus({preventScroll:true})
 else focusTitle()
}
history.scrollRestoration='manual'
addEventListener('popstate',route)
function viewDemand(t,stage){
 if(!t)return
 const switching=atDetail()
 if(!switching){
  remember()
  history.replaceState({...history.state,focusRow:detailURL(t)},'',location.href)
 }
 history[switching?'replaceState':'pushState']({listProject:selectedProject,returnTo:switching?history.state?.returnTo:tab,filters:{...filters}},'',detailURL(t))
 clearView();tab=routeTab();render(stage);focusTitle();window.scrollTo(0,0)
}
function listBack(){
 if(history.state?.returnTo!=null)history.back()
 else go(devBoard?1:0,{clear:true})
}
function go(i,{clear=false,drill=i===1&&!clear?filters.drill:'',project=selectedProject}={}){
 if(devBoard&&i===tab&&!atDetail()&&!clear&&project===selectedProject&&drill===filters.drill)return
 if(!atDetail())remember()
 clearView()
 if(project!==selectedProject&&filters.demandKey)filters.demand=filters.demandKey=''
 selectedProject=clear||(!devBoard&&i===0)?'':project
 if(clear)for(const k in filters)filters[k]=''
 filters.drill=drill
 tab=i
 history.pushState({tab,filters:{...filters}},'',listURL(i))
 render();focusTitle();window.scrollTo(0,0)
}
function chooseDemand(event,index){
 if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
 event.preventDefault()
 viewDemand(current[index])
}
function switchProject(project){
 if(devBoard&&!failed){
  go(tab,{project});document.querySelector('.scope')?.focus()
 }else location.assign(location.pathname+'?'+new URLSearchParams({project,view:views[tab]}))
}
function scopePicker(){return `${projects.length?`<select aria-label="${L("切换项目","Switch project")}" class="ctrl scope" onchange="switchProject(this.value)" ><option value="">${L("全部项目","All projects")}</option>${projects.map(v=>`<option ${v===selectedProject?'selected':''}>${esc(v)}</option>`).join('')}</select>`:''}`}
const jobId=r=>[r.project,r.device,r.run].join('/')
const orderJobs=rows=>[...rows].sort((a,b)=>b.occurred-a.occurred)
function demandTiming(jobs){
 const last=jobs[0],ends=jobs.map(t=>t.started).filter(measured)
 const start=ends.length===jobs.length?Math.min(...ends):null
 const invalid=jobs.some(t=>t.missing||t.clockError)
 const finish=active(last)?last.asOf:last.occurred
 const ranges=[]
 for(const job of jobs){
  const list=job.timeline||[]
  list.forEach((e,i)=>{
   if(e.state!=='running')return
   const end=list[i+1]?.occurred??(active(job)&&job===last?job.asOf:job.occurred)
   if(end>=e.occurred)ranges.push([e.occurred,end])
  })
 }
 let cursor=0,total=0
 for(const [a,b] of ranges.sort((a,b)=>a[0]-b[0])){
  total+=Math.max(0,b-Math.max(a,cursor))
  cursor=Math.max(cursor,b)
 }
 const work=invalid||!ranges.length?null:total
 const durationMs=invalid||start==null?null:finish-start
 return {start,finish:['running','waiting'].includes(last.state)?null:finish,
  delivery:elapsed(durationMs,active(last)&&measured(durationMs)?start:null),
  work:elapsed(work,active(last)&&last.state==='running'&&measured(work)?finish-work:null)}
}
function listHeading(size){
 if(!devBoard)return `<h2>${L("需求列表","Requests")}</h2><span class="count">${size}</span>`
 const key=filters.drill
 const label=key.startsWith('s')?L('重开至 S','Reopened at S')+key.slice(1)+' · '+full[Number(key.slice(1))]:boardMetrics.find(([k])=>k===key)?.[1]
 return `<h2>${L("共","")} ${size} ${L("条需求",size===1?"request":"requests")}</h2>${key?`<button class="board-selection" aria-label="${L("清除","Clear ")}${esc(label)}${L("筛选"," filter")}" onclick="drill('')">${esc(label)} ×</button>`:''}`
}
function demandList(){
 const groups=new Map()
 current.forEach((t,i)=>{
  const key=demandKey(t)
  if(!groups.has(key))groups.set(key,{t,i})
 })
 const jobsByKey=new Map()
 for(const job of all){
  const key=demandKey(job)
  if(!jobsByKey.has(key))jobsByKey.set(key,[])
  jobsByKey.get(key).push(job)
 }
 return `<section class="box demand-list spacer"><div class="line panelhead"><div class="flex">${listHeading(groups.size)}</div><small>${L("按最近更新排序","Recently updated first")}</small></div>
 <div class="demand-grid demand-labels${devBoard?' board-labels':''}"><span>${L("需求名称","Request")}</span><span>${devBoard?L('所属项目','Project'):scopePicker()}</span><span>${L("当前节点","Stage")}</span><span>${L("需求开始时间","Started")}</span><span>${L("需求结束时间","Finished")}</span><span>${L("工作耗时","Active time")}</span><span>${L("交付耗时","Lead time")}</span><span>${L("最近更新","Updated")}</span><span>${L("操作","Action")}</span></div>
 ${[...groups.values()].map(({t,i})=>{
 const jobs=orderJobs(jobsByKey.get(demandKey(t))),latest=jobs[0],timing=demandTiming(jobs)
 const name=heading(jobs.find(j=>j.sessionTitle)||latest)
 return `<a class="demand-grid demand-entry" href="${esc(detailURL(t))}" onclick="chooseDemand(event,${i})">
 <div class="demand-name"><span><b title="${esc(name)}">${esc(name)}</b><small>${jobs.length} ${L("次执行",jobs.length===1?"run":"runs")}</small></span></div>
 <span class="demand-project">${esc(t.project)}</span>
 <div class="where"><strong>S${latest.stage} · ${full[latest.stage]}</strong>${badge(latest.state,statsFor(latest,latest.stage))}</div>
 <time data-name="${L("开始","Started")}">${stamp(timing.start)}</time><time data-name="${L("结束","Finished")}">${timing.finish?stamp(timing.finish):'—'}</time>
 <span data-name="${L("工作耗时","Active time")}">${timing.work}</span><span data-name="${L("交付耗时","Lead time")}">${timing.delivery}</span>
 <time data-name="${L("更新","Updated")}">${stamp(latest.occurred)}</time><span class="action">${L("详情","Details")} ›</span></a>`
 }).join('')||blank(all.length?L('没有符合筛选条件的需求。','No matching requests.'):L('尚未收到 BuildFlow 技能上报的执行记录。','No runs reported by BuildFlow yet.'))}</section>`
}
let jobs=[],owners=[]
function demandStage(i,attempt,index=owners[i]){
 const t=jobs[index]
 if(!t)return
 if(focusRun===t){++detailRequest;$('runNotice').textContent='';phase(i,attempt)}
 else loadDemand(t,i,attempt)
}
function renderDemand(initialStage){
 const p=params(),anchor=all.find(x=>x.project===p.get('project')&&x.device===p.get('device')&&x.run===p.get('run'))
 const backText=history.state?.returnTo===2?L('返回项目知识库','Back to knowledge'):L('返回需求列表','Back to requests')
 const back=`<button class="link demand-back" onclick="listBack()">← ${backText}</button>`
 if(!anchor){
  window.buildFlowGraph(null,[])
  $('app').innerHTML=back+blank(L('找不到该需求。','Request not found.'))
  return
 }
 jobs=orderJobs(all.filter(d=>sameDemand(anchor,d)))
 const t=jobs[0],timing=demandTiming(jobs)
 const {signoff}=quality([t])
 const name=heading(jobs.find(j=>j.sessionTitle)||t)
 document.title=name+' · BuildFlow'
 owners=full.map((_,n)=>{
  const index=jobs.findIndex(r=>r.steps[n]!=null)
  if(index>=0)return index
  const evidence=jobs.findIndex(r=>r.evidence?.includes(n))
  return Math.max(0,evidence)
 })
 const stages=full.map((name,n)=>({...stageCard(jobs[owners[n]],name,n),past:owners[n]>0}))
 const returns=jobs.flatMap((r,index)=>(r.returns||[]).map(x=>({...x,index,time:stamp(x.occurred),
  sourceLabel:returnSource(x),cause:returnCause(x),
  fromLabel:`${full[x.fromStage]} · ${L("第","Round")} ${x.fromAttempt} ${L("轮","")}`,toLabel:`${full[x.stage]} · ${L("第","Round")} ${x.attempt} ${L("轮","")}`
 }))).sort((a,b)=>b.occurred-a.occurred)
 const metrics=[
  [L('最近节点','Latest stage'),'S'+t.stage,full[t.stage]],
  [L('已上报节点','Stages reported'),stages.filter(d=>d.attempt).length,L('共 ','of ')+full.length+L(' 个阶段',' stages')],
  [L('Trace 已关联','Linked traces'),stages.filter(d=>d.trace).length,L('按已关联节点统计','Stages with a trace')],
  [L('重开','Reopened'),returns.length+L(' 次',''),L('跨节点 ','Across stages ')+returns.filter(x=>x.stage!==x.fromStage).length+L(' 次','')],
  [L('工作耗时','Active time'),timing.work,L('执行区间去重，不含等待','Excludes waiting')],
  [L('交付耗时','Lead time'),timing.delivery,L('从首次开始到最近进度','First to latest event')]]
 const session=jobs.map(j=>linkFor(j,'Session')).find(Boolean)
 $('app').innerHTML=`<div class="line breadcrumb">${back}<small>${esc(anchor.project)} / ${L("需求详情","Request details")}</small></div>
 <div class="demand-title"><h1 title="${esc(name)}">${esc(name)}</h1>${badge(t.state,statsFor(t,t.stage))}
 <div class="run-summary">
 <button class="ctrl" onclick="refresh()">${L("刷新","Refresh")}</button>
 ${session?`<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(session)}">Langfuse Session ↗</a>`:''}</div></div>
 <div class="detail-sub"><a class="link" href="${location.pathname}?view=knowledge&project=${encodeURIComponent(anchor.project)}">${L("项目知识库","Knowledge")} ↗</a>
 ${signoff?`<span>${L("本人签收","Your review")} <b>${esc(signed(signoff))}</b></span>`:''}</div>
 ${failed?`<p role="alert">${L("同步异常，显示上次读取的记录。","Sync failed. Showing the last saved records.")}</p>`:''}
 ${jobs.some(j=>j.missing||j.clockError)?`<p class="missing">${L("事件缺失或时间异常，部分耗时不可用。","Missing events or invalid times. Some durations are unavailable.")}</p>`:''}
 <div class="box demand-metrics">${metrics.map(([key,value,desc])=>`<div><small>${key}</small><b>${value}</b><small>${desc}</small></div>`).join('')}</div>
 <div id="runGraph" hidden></div><div id="runNotice" role="status"></div>`
 const sequence=jobs.flatMap((r,index)=>(r.timeline||[]).map(e=>({...e,index,time:stamp(e.occurred),label:statusLabel(e.state)}))).sort((a,b)=>b.occurred-a.occurred)
 window.buildFlowGraph($('runGraph'),[{inline:true,key:demandKey(t),returns,sequence,time:stamp(t.occurred),stage:demandStage,stages}])
 if(initialStage!=null)demandStage(initialStage,undefined,jobs.indexOf(anchor))
}
async function loadDemand(t,stage,attempt){
 const serial=++detailRequest
 $('runNotice').textContent=L('正在读取阶段资料…','Loading stage records…')
 try{
  const data=await pages('/v1/runs/'+t.device+'/'+t.run,'events',t.project)
  if(serial!==detailRequest||!atDetail())return
  focusRun=t;events=data.filter(e=>e.payload.kind!=='trace').map(({payload,...e})=>({...e,...payload}))
  $('runNotice').textContent=''
  phase(stage,attempt)
 }catch{
  if(serial!==detailRequest||!$('runNotice'))return
  $('runNotice').innerHTML=`${L("无法读取阶段资料。","Could not load this stage.")}<button class="link" id="retryStage">${L("重试","Retry")}</button>`
  $('retryStage').onclick=()=>loadDemand(t,stage,attempt)
 }
}
async function withTrace(t){
 if('traceId' in t||!t.sessionId||!crypto.subtle)return t
 const bytes=new TextEncoder().encode([t.sessionId,t.project,t.run].join(':'))
 const hash=await crypto.subtle.digest('SHA-256',bytes)
 return {...t,traceId:Array.from(new Uint8Array(hash,0,16),b=>b.toString(16).padStart(2,'0')).join('')}
}
function stepStatus(t,i){
 if(t.steps[i])return t.steps[i]
 if(t.evidence?.includes(i))return 'evidence'
 return t.steps[0]&&i>t.stage&&!t.missing&&t.state!=='completed'?'idle':'unknown'
}
const returnSource=x=>({human:L('人工反馈','User feedback'),ai:L('AI 评审','AI review'),unknown:L('来源未记录','Unknown source')})[x.source]
const returnCause=x=>x.reasonCode==='review'?L('评审未通过','Review failed'):x.reasonCode==='rejected'?L('用户未通过验收','User rejected delivery'):x.reasonCode==='addition'?L('需求追加','Added scope'):reasons[x.reasonCode]||L('原因未记录','Unknown reason')
const verified=d=>/^https:\/\/[a-z0-9-]+\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(d.url||'')&&(!d.sync||d.sync==='verified')
function material(d){
 const text=esc(d.title||(d.project+' · '+(docs[d.doc]||L('文档','Document'))))
 if(!verified(d))
 return `<div class="artifact">${text} · ${d.sync==='failed'?L('同步失败','Sync failed'):L('待核验','Unverified')}</div>`
 return `<a class="artifact" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer"><span class="square" ${paint(0)}>${I('book')}</span><div><b>${text}</b><small>${d.version?'v'+d.version+' · ':''}${L("已核验","Verified")}</small></div><span class="link">${L("打开飞书","Open Feishu")} ${I('right',14)}</span></a>`
}
function knowledgeRows(){
 const match=knowledgeQuery.trim().toLowerCase()
 const groups=new Map()
 for(const [i,k] of knowledge.entries()){
  if(selectedProject&&k.project!==selectedProject)continue
  if(lineOfBusiness&&lineOfBusiness!==k.product)continue
  const baseline=k.kind==='baseline'
  const t=baseline?null:all.find(r=>r.run===k.run&&r.device===k.device&&r.project===k.project)
  const key=[k.project,k.product,baseline?'baseline':t?demandKey(t):k.device+'/'+k.run].join('/')
  if(!groups.has(key))groups.set(key,{baseline,project:k.project,product:k.product,title:baseline?L('应用知识库','Project handbook'):t?.sessionTitle||L('交付复盘','Retrospective'),items:[]})
  const group=groups.get(key)
  if(!group.items.some(x=>x.url===k.url&&x.summary===k.summary))group.items.push({...k,i,t})
 }
 const renderItem=(k,base)=>`<div class="kb-note"><p>${esc(k.summary)}</p><div class="line"><div class="flex">
 ${base?`<b>${L("版本","Version")} v${k.version}</b>`:k.t?`<button class="link" onclick="sourceRun(${k.i})">${L("来源需求","Source request")}</button>`:''}
 <small>${stamp(k.occurred)}</small></div>
 ${verified(k)?`<a class="link" referrerpolicy="no-referrer" rel="noopener noreferrer" href="${esc(k.url)}" target="_blank">${L("飞书原文","Open Feishu")} ↗</a>`:''}</div></div>`
 return [...groups.values()].sort((a,b)=>Number(b.baseline)-Number(a.baseline)).map(g=>{
  const items=g.items.filter(k=>[g.project,g.title,k.summary].join(' ').toLowerCase().includes(match))
  if(!items.length)return ''
  if(g.baseline)items.sort((a,b)=>b.version-a.version)
  const [first,...older]=items
  return `<article class="kb-row"><div class="kb-head"><small>${esc(g.project)} · ${esc(g.product.toUpperCase())} ${L("端","")}</small><b>${esc(g.title)}</b></div>
   ${renderItem(first,g.baseline)}
   ${older.length?`<details><summary>${g.baseline?L('历史版本','Earlier versions'):L('更早复盘','Earlier reviews')} · ${older.length}</summary>${older.map(k=>renderItem(k,g.baseline)).join('')}</details>`:''}</article>`
 }).join('')||blank(knowledge.some(k=>!selectedProject||k.project===selectedProject)?L('没有匹配的项目知识','No matching notes'):L('本项目暂无已归档的知识条目。本机模式请查看项目手册。','No archived notes yet. Local-only projects keep notes in the project handbook.'))
}
function library(){
 return `<section class="box kb"><div class="kb-toolbar"><label class="ctrl search">${I('search')}<input aria-label="${L("搜索项目知识","Search notes")}" placeholder="${L("搜索项目知识","Search notes")}" value="${esc(knowledgeQuery)}" oninput="knowledgeQuery=this.value;$('entries').innerHTML=knowledgeRows()"></label>
 <select class="ctrl" aria-label="${L("知识产品类型","Product audience")}" onchange="lineOfBusiness=this.value;$('entries').innerHTML=knowledgeRows()">${[['',L('所有产品类型','All audiences')],['b',L('B 端','B ')],['c',L('C 端','C ')]].map(([v,n])=>`<option value="${v}" ${lineOfBusiness===v?'selected':''}>${n}</option>`).join('')}</select></div><div id="entries">${knowledgeRows()}</div></section>`
}
function sourceRun(i){
 const k=knowledge[i],t=all.find(t=>t.project===k.project&&t.run===k.run&&t.device===k.device)
 if(t)viewDemand(t,8)
}
function stageCard(t,name,i){
 const status=stepStatus(t,i),data=t.stageStats?.[i]
 const card={name,status,label:status==='done'?L('已完成','Completed'):statusLabel(status,statsFor(t,i))}
 if(!data)return card
 const docs=materials.filter(d=>d.project===t.project&&d.run===t.run&&d.device===t.device&&d.stage===i&&d.attempt===data.attempt&&d.sync==='verified'&&verified(d))
 const version=Math.max(0,...docs.map(d=>Number(d.version)||0))
 return {...card,docs:docs.length,attempt:data.attempt,version,trace:linkFor(t,'Trace')}
}
function render(initialStage){
 topBar()
 if(atDetail()&&loaded){renderDemand(initialStage);return}
 document.title='BuildFlow · '+(devBoard||tab?tabNames[tab]:L('需求列表','Requests'))
 const toolbar=`<div class="tools tabletools"><div class="fuzzy" id="demandBox"></div>${option('stage',L('全部节点','All stages'),full.map((s,i)=>[String(i),'S'+i+' · '+s]))}${option('state',L('全部状态','All statuses'),Object.entries(labels).slice(0,7))}${option('range',L('全部时间','All time'),devBoard?['7','14','30'].map(x=>[x,L('近 ','Last ')+x+L(' 天',' days')]):[['today',L('今天','Today')],['week',L('近 7 天','Last 7 days')]])}
 <label class="ctrl search">${I('search')}<input id="query" type="search" aria-label="${L("搜索项目、","Search project, ")}Trace、Session ${L("或执行编号","or run ID")}" placeholder="${devBoard?L('项目、Trace 或执行编号','Project, trace or run ID'):L('项目、Trace、Session、编号','Project, trace, session or ID')}"  value="${esc(filters.query)}" oninput="search(this)"></label><button class="link" onclick="go(tab,{clear:true})">${L("重置","Reset")}</button></div>`
 $('app').innerHTML=`<div class="line titlebar"><div class="flex"><h1>${(devBoard||tab?tabNames[tab]:L('需求交付','Delivery'))}</h1>${tab||devBoard?scopePicker():''}</div><div class="flex"><button class="ctrl" onclick="refresh()">${I('pulse')}${lastUpdate?L('更新于 ','Updated ')+stamp(lastUpdate):L('刷新','Refresh')}</button>${devBoard&&!tab?`<button class="ctrl board-action" onclick="boardPrompt()">${L("用 Codex 复盘","Review with Codex")}</button>`:''}</div></div>
 ${failed?`<p role="alert" class="hint" style="--color:#b67707;--tint:#fff3df">${L("暂时无法读取执行状态。仅保留上次成功同步的数据。","Could not refresh runs. Showing the last successful sync.")}</p>`:''}
 ${!loaded?blank(failed?L('请稍后重试','Try again later'):L('正在读取个人工作区…','Loading workspace…')):tab===2?library():toolbar+'<div id="filteredRuns"></div>'}
 <div class="foot">BuildFlow · ${L("仅记录明确启用的技能任务","Only explicitly enabled tasks are tracked")} · ${L("每 5 秒刷新","Refreshes every 5 seconds")}</div>`
 window.buildFlowGraph(null,[])
 if(loaded&&tab!==2)bindFilters()
}
const demandKey=t=>t.sessionId?(devBoard?t.project+'/':'')+t.sessionId:t.project+'/'+t.device+'/'+t.run
let applyFilters=()=>{}
function bindFilters(){
 const recent=new Map()
 for(const job of orderJobs(all))if(!recent.has(demandKey(job)))recent.set(demandKey(job),job)
 const visible=selectedProject?all.filter(t=>t.project===selectedProject):all
 const demands=groupOptions(visible.map(t=>[demandKey(t),heading(t),t.sessionId,t.run,t.traceId]))
 applyFilters=()=>{
  const midnight=new Date();midnight.setHours(0,0,0,0)
  const lower=filters.range==='today'?+midnight:filters.range==='week'?+midnight-6*86400000:0
  const demandHits=matchKeys(demands,'demand',filters)
  if(devBoard){
   const groups=boardScope(visible,demandHits)
   current=groups.filter(g=>g.tags.has(filters.drill||'')).flatMap(g=>g.rows)
   $('filteredRuns').innerHTML=tab===1?demandList():renderBoard(groups)+qualityPanel()
   return
  }
  current=visible.filter(t=>{
   const latest=recent.get(demandKey(t))
   return (!filters.stage||String(latest.stage)===filters.stage)&&latest.occurred>=lower&&(!filters.state||latest.state===filters.state)&&demandHits.has(demandKey(t))&&
   [t.project,t.run,t.traceId,t.previousRun,t.sessionId,t.sessionTitle,heading(t),sampleTitle(t)].join(' ').toLowerCase().includes(filters.query.toLowerCase().trim())})
  $('filteredRuns').innerHTML=demandList()+qualityPanel()
 }
 filterBox('demand',L('需求','Request'),demands,filters,applyFilters)
 applyFilters()
}
const dayMs=86400000
const boardDay=t=>Math.floor((t+8*3600000)/dayMs)
const boardMetrics=[['',L('全部需求','All requests')],['active',L('进行中','In progress')],['waiting',L('待处理','Needs review')],['completed',L('已归档','Archived')],['failed',L('异常','Failed')],['again',L('曾重开','Reopened')]]
function boardScope(visible,hits){
 const days=Number(filters.range),today=boardDay(Date.now()),groups=new Map()
 for(const t of orderJobs(visible)){
  const key=demandKey(t)
  if(!groups.has(key))groups.set(key,[])
  groups.get(key).push(t)
 }
 const query=filters.query.trim().toLowerCase()
 const demands=[]
 for(const rows of groups.values()){
  const t=rows[0]
  if(!hits.has(demandKey(t))||filters.stage&&String(t.stage)!==filters.stage||filters.state&&t.state!==filters.state||
   days&&(today-boardDay(t.occurred)>=days||boardDay(t.occurred)>today))continue
  if(query&&!rows.some(r=>[r.project,r.run,r.sessionId,r.sessionTitle,r.traceId,r.previousRun,heading(r),sampleTitle(r)].join(' ').toLowerCase().includes(query)))continue
  const changes=rows.flatMap(r=>r.returns||[])
  const tags=new Set(['',['waiting','failed','completed'].includes(t.state)?t.state:'active'])
  for(const e of changes)tags.add('again').add('s'+e.stage)
  demands.push({t,rows,tags,changes})
 }
 return demands
}
function boardTrend(groups){
 const count=Number(filters.range)||14,today=boardDay(Date.now())
 const dates=Array.from({length:count},(_,i)=>today-count+1+i)
 const series=dates.map(day=>({day,opened:0,closed:0}))
 for(const {t,rows} of groups){
  const start=rows.reduce((min,j)=>Math.min(min,j.started||j.occurred),Infinity)
  const first=series[boardDay(start)-dates[0]],last=series[boardDay(t.occurred)-dates[0]]
  if(first)first.opened++
  if(last&&t.state==='completed')last.closed++
 }
 const max=Math.max(1,...series.flatMap(s=>[s.opened,s.closed]))
 const label=d=>new Date(d*dayMs).toISOString().slice(5,10).replace('-','/')
 const lines=[['opened','#4869d8'],['closed','#078976']].map(([key,color])=>{
  const pts=series.map((s,i)=>[i*456/(count-1)+36,114-s[key]*98/max])
  return `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2.6"/>`+
   pts.map(([x,y],i)=>series[i][key]?`<circle cx="${x}" cy="${y}" r="4" fill="${color}"><title>${label(dates[i])} ${key==='closed'?L('归档','Archived'):L('新增','New')} ${series[i][key]}</title></circle>`:'').join('')
 }).join('')
 return `<div class="line"><h2>${L("交付趋势","Delivery trend")}</h2><small>${L("近","Last")} ${count} ${L("天","days")}　<span style="color:#4869d8">● ${L("新增","New")}</span>　<span style="color:#078976">● ${L("归档","Archived")}</span></small></div>
 <svg viewBox="0 0 504 130" preserveAspectRatio="none" role="img" aria-label="${series.map(s=>label(s.day)+L(' 新增 ',' New ')+s.opened+L(' 归档 ',' Archived ')+s.closed).join('，')}">
 <g font-size="13" fill="#69778a"><text x="0" y="20">${max}</text><text x="0" y="117">0</text></g>
 <path d="M36 16H492 M36 65H492 M36 114H492" fill="none" stroke="#e3e9f2" stroke-dasharray="5 5"/>${lines}</svg>
 <div class="line">${dates.filter((_,i)=>i===0||i===Math.floor(count/2)||i===count-1).map(d=>'<small>'+label(d)+'</small>').join('')}</div>`
}
function drill(key){
 go(1,{drill:key})

}
function renderBoard(groups){
 const count=key=>groups.filter(g=>g.tags.has(key)).length
 const pick=key=>`data-drill="${key}" title="${L("查看对应需求列表","View matching requests")}" onclick="drill('${key}')"`
 const cards=boardMetrics.map(([key,label])=>`<button ${pick(key)}><span>${label}</span><b>${count(key)}</b></button>`).join('')
 const allEdges=groups.flatMap(g=>g.changes)
 const ranked=full.map((name,i)=>({name,i,n:count('s'+i),times:allEdges.filter(e=>e.stage===i).length}))
  .filter(x=>x.n).sort((a,b)=>b.n-a.n||b.times-a.times)
 const bars=ranked.map(({name,i,n,times})=>`<button ${pick('s'+i)}>S${i} · ${name}<span><i style="width:${100*n/groups.length}%"></i></span>${n} ${L("条",n===1?"request":"requests")} · ${times} ${L("次","")}</button>`).join('')
 const reasonsByType=new Map()
 for(const e of allEdges){
  const label=({revision:L('需求修订','Revised'),addition:L('需求新增','New scope')}[e.changeCode]||reasons[e.reasonCode]||L('原因未记录','Unknown reason'))
  reasonsByType.set(label,(reasonsByType.get(label)||0)+1)
 }
 return `<div class="board-cards">${cards}</div>
 <div class="board-charts"><section class="box">${boardTrend(groups)}</section>
 <section class="box"><div class="line"><h2>${L("重开节点排行","Reopened stages")}</h2><small>${L("需求数","Requests")} · ${L("重开次数","Reopens")}</small></div>
 <div class="board-bars">${bars||`<p>${L("当前范围没有重开记录","No reopened stages in this selection.")}</p>`}</div>
 <small>${L("按目标节点去重，含修订、退回和重试。点选查看涉及的需求。","Each request counts once per stage. Select a stage to inspect revisions, returns and retries.")}</small></section></div>
 <div class="board-note" role="status">${L("按最近活动筛选","Based on recent activity")} · ${L("北京时间","UTC+8")}
 ${allEdges.length?'　'+[...reasonsByType].map(([k,n])=>esc(k)+' '+n+L(' 次','')).join(' / ')+L('（其中 ',' (including ')+allEdges.filter(e=>e.inferred).length+L(' 次路径为推断）',' inferred)'):''}</div>`
}
function boardPrompt(){
 const recent=Number(filters.range)||14
 const args=JSON.stringify({recent,...selectedProject?{project:selectedProject}:{}})
 const prompt=chinese?`调用 buildflow_dashboard，首批参数 ${args}，按 nextPage 翻页并按匿名需求编号去重。仅统计近 ${recent} 天内发生的退回，按北京时间自然日计算。区分明确记录和推断、需求调整和修复、构建和测试。给出独立需求数、总需求数、事件数、路径、可用的技能版本和证据缺口。至少两条独立需求有明确记录才列为共性问题。有截断时标记样本不完整。给出对应 BuildFlow Skill 的最小修改建议和可执行的回归用例，先等我确认再改动。`:`Call buildflow_dashboard with ${args}. Follow nextPage and deduplicate request IDs. Count only returns in the last ${recent} calendar days (UTC+8). Separate recorded from inferred paths, scope changes from fixes, and build from test failures. Include affected and total requests, event counts, paths, skill versions and missing evidence. A recurring issue requires explicit evidence from at least two requests. Flag truncated results. Propose a minimal BuildFlow Skill update with a regression test and wait for approval before making changes.`
 show(L('用 Codex 复盘','Review with Codex'),`<p>${L("复制指令到已连接 BuildFlow 的 Codex 会话。仅沿用项目与时间范围，其他筛选不参与复盘。选择全部时间时，默认取最近 14 天。","Paste this into Codex with BuildFlow connected. Only project and time filters apply. All time defaults to 14 days.")}</p>
 <textarea id="boardText" aria-label="${L("复盘指令","Review prompt")}">${esc(prompt)}</textarea>
 <button class="ctrl" onclick="copyBoard(this)">${L("复制指令","Copy prompt")}</button><p role="status" id="copyState"></p>`)
}
async function copyBoard(button){
 const field=$('boardText')
 try{await navigator.clipboard.writeText(field.value);button.textContent=L('已复制','Copied')}
 catch{field.select();$('copyState').textContent=L('已选中，请手动复制。','Text selected. Copy it manually.')}
}

function search(input){filters.query=input.value;applyFilters()}
async function refresh(){
 if(busy)return
 busy=true
 try{
 const names=(await get('/v1/projects')).projects
 if(selectedProject&&!names.includes(selectedProject)){
   snapshot='';projects=names;all=[];knowledge=[];materials=[];loaded=true;failed=!!selectedProject;render();return
 }
 // A project filters lists, never the executions belonging to a session.
 const scope=names
 const results=await Promise.all(scope.map(async project=>{
  const [runs,docs,entries]=await Promise.all([pages('/v1/runs','runs',project),
   get(scoped('/v1/materials',project)),pages('/v1/knowledge','entries',project)])
  return {runs,docs,entries:entries.map(entry=>({...entry,project}))}
 }))
 const newest=(a,b)=>b.occurred-a.occurred
 const runs=results.flatMap(x=>x.runs)
 if(scope.length>1)runs.sort(newest)
 const m=results.flatMap(x=>x.docs),k=results.flatMap(x=>x.entries).sort(newest)
 const sample=runs.find(active)
 if(sample)clockOffset=sample.asOf-performance.now()
 // Polling advances the clocks without remounting the graph or losing the current selection.
 const next=JSON.stringify([runs.map(t=>active(t)?{...t,asOf:null,elapsedMs:clockStart(t)}:t),m,k,names])
 const unchanged=loaded&&!failed&&next===snapshot&&(!devBoard||boardDay(lastUpdate)===boardDay(Date.now()))
 lastUpdate=Date.now()
 if(unchanged){const btn=document.querySelector('.titlebar button');if(btn)btn.innerHTML=I('pulse')+L('更新于 ','Updated ')+stamp(lastUpdate);return}
 all=await Promise.all(runs.map(withTrace));snapshot=next;materials=m;knowledge=k;projects=names;loaded=true;failed=false
 }catch{failed=true}finally{busy=false}
 render()
}
function show(title,html){
 const modal=$('modal')
 modal.className='drawer'
 modal.innerHTML=`<div class="line"><h2 id="dialogtitle">${title}</h2><button aria-label="${L("关闭","Close")}" class="x" onclick="this.closest('dialog').close()">${I('x')}</button></div>${html}`
 modal.setAttribute('aria-labelledby','dialogtitle')
 if(!modal.open)modal.showModal()
 modal.scrollTop=0
}
let focusRun,events
function stageTiming(t,end){
 if(!end||t.clockError||t.missing||end.state==='skipped')return {}
 const live=active(t)&&end.stage===t.stage&&end.state===t.state&&end.occurred===t.occurred
 const ms=end.elapsedMs??(!t.missing&&end.started!=null?end.occurred-end.started:null)
 if(live&&t.asOf>=end.occurred){
  const start=measured(ms)?end.occurred-ms:null
  return {start,ms:start==null?null:t.asOf-start,at:start}
 }
 return {at:end.started,ms:['done','completed','failed','superseded'].includes(end.state)?ms:null}
}
function attemptTiming(rows){
 const end=rows.at(-1)
 if(!end)return {}
 const started=rows.find(e=>e.state==='running')?.occurred
 // A historical event may arrive after the current stage snapshot.
 const attempt=focusRun.stageStats?.[end.stage]?.attempt
 const current=end.stage===focusRun.stage&&(attempt==null||attempt===end.attempt)
 const result=stageTiming(focusRun,{...end,started,stage:current?end.stage:null})
 if(current&&!focusRun.clockError&&!focusRun.missing&&active(focusRun)&&end.state==='waiting'&&focusRun.state==='waiting'&&end.occurred===focusRun.occurred&&end.occurred<=focusRun.asOf){
  result.wait=rows[rows.findLastIndex(e=>e.state!=='waiting')+1].occurred
 }
 return result
}
function artifactsFor(stage,attempt){
 const links=new Map()
 for(const d of events)if(d.kind==='artifact'&&d.stage===stage&&d.attempt===attempt)links.set(d.doc+':'+d.version,d)
 return [...links.values()]
}
function grades(rows){
 return {review:rows.findLast(e=>e.reviewerScore!=null),score:rows.findLast(e=>e.quality!=null)}
}
function checkResults(name,mask,weights){
 if(!Number.isInteger(mask))return ''
 return '<p class="minor">'+name+' · '+[0,1,2,3].map(i=>L('第','Check ')+(i+1)+L('项',' ')+(mask&(1<<i)?L('通过','Passed'):L('未通过','Failed'))+(weights?.[i]?L('（',' (')+Number(weights[i])+L(' 分）',' pts)'):'')).join(' · ')+'</p>'
}
function ruleTable(row,review){
 if(!row?.criteria)return ''
 const verdict=(mask,i)=>mask==null?L('未评','Not rated'):mask&(1<<i)?L('通过','Passed'):L('未通过','Failed')
 return reportTable([L('评估标准','Criteria'),L('权重','Weight'),L('自动','Automatic'),L('独立评审','Independent review')],row.criteria.map((name,i)=>[
  name,row.weights[i]+L(' 分',' pts'),verdict(row.checks,i),verdict(review?.reviewerChecks,i)]))
}
function versions(row,score){
 if(!row)return ''
 const values=[({langfuse:L('Langfuse 在线','Langfuse Online'),local:L('本地备份','Local backup'),cache:L('缓存快照','Cached snapshot')}[row.resourceSource]||(row.rubricVersion===0?L('本地备份','Local backup'):'')),row.rootVersion!=null&&L('主技能 v','Main skill v')+row.rootVersion,row.product&&row.product.toUpperCase()+L(' 端',' '),row.skillVersion!=null&&L('技能 v','Skill v')+row.skillVersion,
  row.promptVersion!=null&&L('模板 v','Template v')+row.promptVersion,row.rubricVersion!=null&&L('评估标准 ','Criteria ')+(row.rubricVersion?'v'+row.rubricVersion:L('本地备份','Local backup')),
  score?.threshold!=null&&L('达标线 ','Threshold ')+score.threshold]
 return values.filter(Boolean).join(' · ')
}
function originNote(rows){
 const first=rows[0]
 if(!first)return ''
 const link=focusRun.returns?.find(r=>r.stage===first.stage&&r.attempt===first.attempt)
 if(link)return `<p class="minor">${returnSource(link)} · ${returnCause(link)} · ${L("来自","From ")}${full[link.fromStage]}${L("第"," · Round")} ${link.fromAttempt} ${L("轮","")}${link.inferred?L('（路径按顺序推断）',' (inferred from order)'):''}</p>`
 const explicit=rows.find(e=>e.fromStage!=null&&e.fromAttempt!=null)
 const prev=events.slice(0,events.indexOf(first)).findLast(e=>e.kind==='stage')
 const actions={retry:L('重试','Retry'),return:L('回退','Return'),repeat:L('再次执行','Run again'),addition:L('需求追加','Added scope'),revision:L('需求修订','Revised')}
 const inferred=prev?.stage===first.stage?(prev.state==='failed'?L('重试','Retry'):L('再次执行','Run again')):prev?.stage>first.stage?L('回退','Return'):null
 const action=explicit?actions[explicit.changeCode]:inferred
 if(!action)return ''
 return `<p class="minor">${action} · ${full[explicit?.fromStage??prev.stage]} · ${L("第","Round")} ${explicit?.fromAttempt??prev.attempt} ${L("轮","")}${explicit?'':L('（按事件顺序推断）',' (inferred from events)')}</p>`
}
function assessment(row,score,review,item){
 const rules=ruleTable(score,review)||(checkResults(L('自动检查','Automatic checks'),score?.checks,score?.weights)+checkResults(L('独立评审','Independent review'),review?.reviewerChecks,score?.weights))
 const info=versions(row,score)
 const edits=item?.changes.map(c=>`${scoreReason[c.reason]||L('复评','Reassessment')}${c.delta==null?'':(c.delta>0?' +':' ')+c.delta}`).join(' · ')
 const adjusted=edits||item?.points?`<p>${esc(edits)}${item.points?L(' 归因扣分 ',' Deductions ')+item.points:''}${item.adjusted!=null?L(' · 调整后 ',' · Adjusted ')+item.adjusted+L(' 分',' pts'):''}</p>`:''
 const details=rules+(info?`<p class="minor">${esc(info)}</p>`:'')
 if(!score&&!review&&!adjusted&&!details)return ''
 return `<section class="node-review">
 ${score?`<p>${L("自动检查","Automatic checks")} <b>${score.quality} / 100</b></p>`:''}
 ${review?`<p>${L("独立评审","Independent review")} <b>${review.reviewerPassed?L('已通过','Passed'):L('需要修改','Changes needed')} · ${review.reviewerScore} / 100</b></p>`:''}
 ${adjusted}${details?`<details><summary>${L("评估标准与版本","Criteria and versions")}</summary>${details}</details>`:''}</section>`
}
function phase(i,n){
 const part=events.filter(e=>e.stage===i&&['stage','artifact','evidence'].includes(e.kind))
 const attempts=[...new Set(part.map(e=>e.attempt).filter(Number.isInteger))].sort((a,b)=>a-b)
 const stats=focusRun.stageStats?.[i],status=stepStatus(focusRun,i)
 const currentAttempt=stats?.attempt??attempts.at(-1)
 n??=currentAttempt
 const rows=part.filter(e=>e.attempt===n&&e.kind==='stage'),latest=rows.at(-1)
 const links=artifactsFor(i,n)
 const related=materials.filter(d=>d.project===focusRun.project&&d.stage===i&&!d.run&&!links.some(l=>l.url===d.url))
 const proofs=part.filter(e=>e.attempt===n&&e.kind==='evidence')
 const q=quality([focusRun]),item=q.items.find(a=>a.stage===i&&a.attempt===n)
 const latestAttempt=n===currentAttempt&&status!=='stale'
 const {review,score}=grades(rows)
 const {ms,start,wait}=attemptTiming(rows)
 const skip={local:L('本机交付','Local delivery'),declined:L('决定不发布','Release declined'),deferred:L('暂缓发布','Release deferred')}[item?.skipReason]
 const decision={accepted:L('用户已接受','Accepted'),rejected:L('用户已拒绝','Rejected'),authorized:L('已授权私有发布','Private release authorized')}[item?.decision]
 const result=skip||decision
 const sources=jobs.map((r,k)=>({r,k})).filter(({r})=>r.stageStats?.[i]||r.evidence?.includes(i)||jobId(r)===jobId(focusRun))
 const trace=linkFor(focusRun,'Trace')
 const outgoing=focusRun.returns?.filter(r=>r.fromStage===i&&r.fromAttempt===n)||[]
 const index=jobs.findIndex(j=>jobId(j)===jobId(focusRun))
 show('S'+i+' · '+full[i],`<div class="node-info">
 ${index>0?`<p class="minor">${L("历史执行","Earlier runs")} · ${esc(focusRun.project)} · ${stamp(focusRun.started??focusRun.occurred)}</p>`:''}
 ${sources.length>1?`<label class="history-picker">${L("历史执行","Earlier runs")}<select class="ctrl" aria-label="${L("节点历史执行","Stage history")}" onchange="demandStage(${i},undefined,Number(this.value))">${sources.map(({r,k})=>`<option value="${k}" ${jobId(focusRun)===jobId(r)?'selected':''}>${esc(r.project)} · ${stamp(r.started||r.occurred)} · ${L("第","Round")} ${jobs.length-k} ${L("次","")}</option>`).join('')}</select></label>`:''}
 ${trace&&latest?`<a href="${esc(trace)}" target="_blank" rel="noopener noreferrer" class="link">${L("本次执行","Current run")} Trace ↗</a>`:''}
 ${attempts.length>1?`<div class="rounds">${attempts.map(a=>`<button class="${a===n?'chosen':''}" aria-pressed="${a===n}" onclick="phase(${i},${a})">${L("第","Round")} ${a} ${L("轮","")}</button>`).join('')}</div>`:''}
 ${status==='stale'?`<p class="missing">${L("需求已修订，本阶段需要重新确认。","The request changed. Review this stage again.")}</p>`:''}
 ${!latest?`<p class="minor">${status==='idle'?L('本阶段尚未开始','This stage has not started'):L('未采集到本阶段的执行记录','No recorded runs for this stage')}</p>`:
 `<div class="phase-state"><b ${paint(pal[latest.state]??5)}>${esc(reason(latest))}</b>
 ${measured(ms)?`<span>${L("本轮耗时","Duration")} ${elapsed(ms,start)}</span>`:''}${wait!=null?`<span>${L("已等待","Waiting")} ${elapsed(null,wait)}</span>`:''}</div>`}
 ${originNote(rows)}
 ${outgoing.map(r=>`<div class="node-return">${returnSource(r)} · ${returnCause(r)}<button class="link" onclick="demandStage(${r.stage},${r.attempt},${index})">${L("查看","View ")}${full[r.stage]}${L("第"," · Round")} ${r.attempt} ${L("轮","")} →</button></div>`).join('')}
 ${rows.length?`<section class="node-log"><h3>${L("执行记录","Run history")}</h3>${rows.map(e=>`<div><time>${stamp(e.occurred)}</time><span>${esc(reason(e))}</span></div>`).join('')}</section>`:''}
 ${result?`<p>${esc(result)}</p>`:''}
 ${links.length?`<section><h3>${L("交付产物","Artifacts")}</h3>${links.map(material).join('')}</section>`:latest?`<section><h3>${L("交付产物","Artifacts")}</h3><p class="minor">${L("本轮暂无产物记录","No artifacts for this round")}</p></section>`:''}
 ${i===6&&latestAttempt&&q.cases.length?`<p class="test-result">${L("本次执行","Current run")} · ${L("用例通过","Tests passed")} ${q.passed}/${q.cases.length}${q.recovered?L(' · 复测恢复 ',' · Recovered ')+q.recovered+L(' 项',' items'):''}</p>`:''}
 ${assessment(latest&&stats?.attempt===n?{...stats,...latest}:latest,score,review,item)}
 ${proofs.length?`<p class="minor">${L("历史资料","Past records")} · ${stamp(proofs.at(-1).committed)}，${L("不能据此确认本轮执行结果或耗时。","These records do not confirm the latest result or duration.")}</p>`:''}
 ${related.length?`<section><h3>${L("项目参考资料","Project references")}</h3>`+related.map(material).join('')+'</section>':''}
 </div>`)
}
if(params().get('view')==='records'&&!atDetail())history.replaceState(history.state,'',listURL(0))
tab=routeTab()
if(history.state?.filters)Object.assign(filters,history.state.filters)
if(tab!==1)filters.drill=''
render();refresh()
setInterval(tick,1000)
setInterval(()=>{if(!document.hidden&&!$('modal').open&&!['INPUT','SELECT'].includes(document.activeElement.tagName))refresh()},5000)
