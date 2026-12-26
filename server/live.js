const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const stamp=n=>n?new Date(n).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'未知'
const measured=ms=>Number.isFinite(ms)&&ms>=0
const duration=ms=>!measured(ms)?'未知':ms<1000?ms+' ms':Math.floor(ms/3600000)+':'+[Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>('0'+n).slice(-2)).join(':')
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
const labels={running:'执行中',waiting:'等待中',done:'阶段完成',failed:'异常',skipped:'已跳过',completed:'已完成',superseded:'需求修订',unknown:'未采集',evidence:'有历史资料',idle:'未开始',stale:'待重新确认'}
const pal={running:0,waiting:1,done:2,failed:3,skipped:4,completed:2,superseded:4,unknown:5,evidence:0,idle:5,stale:1}
const reasons={approval:'等待授权',requirements:'需求待确认',prototype:'原型待确认',test:'测试未通过',build:'构建异常',timeout:'执行超时',deployment:'部署异常',interrupted:'执行中断',review:'待复核',rejected:'用户未通过',revision:'需求修订',dependency:'依赖不可用'}
const docs={prd:'需求文档',prototype:'交互原型',design:'技术方案',report:'阶段报告',review:'评审记录',release:'发布记录',test:'测试报告',notes:'项目记录',spec:'产品规格',code:'编码记录'}
function statusLabel(state,data={}){
 const code=data.reasonCode
 if(state==='waiting'){
  if(code==='review')return '待复核'
  if(code==='interrupted')return '已暂停'
  if(code==='approval'&&data.stage===7)return '待授权'
  if(['requirements','prototype','approval'].includes(code))return '待确认'
 }
 if(state==='failed'){
  if(code==='rejected')return '用户未通过'
  if(code==='review')return data.reviewerPassed===false?'评审未通过':'未通过'
 }
 return labels[state]||labels.unknown
}
function reason(e){
 if(e.state==='superseded'||e.state==='failed'&&e.reasonCode==='review')return statusLabel(e.state,e)
 if(e.state==='waiting'&&e.reasonCode==='approval')return {1:'需求待确认',2:'原型待确认',7:'发布待授权'}[e.stage]||'等待授权'
 return reasons[e.reasonCode]||statusLabel(e.state,e)
}
const statsFor=(t,i)=>t.stageStats?.[i]??(i===t.stage?t:{})
const badge=(s,data)=>`<span class="pill" ${paint(pal[s]??5)}><i class="dot"></i>${statusLabel(s,data)}</span>`
const blank=t=>`<div class="empty">${t}</div>`
const filters={stage:'',demand:'',demandKey:'',state:'',range:'',query:''}
let selectedProject=new URL(location.href).searchParams.has('run')?history.state?.listProject||'':new URL(location.href).searchParams.get('project')||'',projects=[],knowledge=[],knowledgeQuery='',lineOfBusiness=''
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
function topBar(){
 $('bar').innerHTML=`<div class="flex"><button class="logo" onclick="go(0,true)"><!--BRAND--></button><nav>${[0,2].map(i=>`<button class="navbtn ${tab===i?'active':''}" onclick="go(${i})">${I(['grid','list','book'][i])}${i?'项目知识库':'执行概览'}</button>`).join('')}</nav></div><div class="flex"><a class="demo" href="/demo">交互原型</a><span class="avatar">${I('monitor')}</span></div>`
}
const option=(k,label,opts)=>`<select class="ctrl" aria-label="${label}" onchange="filters.${k}=this.value;render()"><option value="">${label}</option>${opts.map(([v,t])=>`<option value="${esc(v)}" ${filters[k]===v?'selected':''}>${esc(t)}</option>`).join('')}</select>`
const sameDemand=(a,b)=>demandKey(a)===demandKey(b)
const heading=t=>t.sessionTitle||(t.sessionId?'需求 '+t.sessionId.slice(3,11):t.project+' · '+t.run.slice(0,8))
const params=()=>new URLSearchParams(location.search)
const atDetail=()=>params().has('run')
const detailURL=t=>'/?'+new URLSearchParams({project:t.project,device:t.device,run:t.run})
const listURL=i=>'/?'+new URLSearchParams({...(selectedProject?{project:selectedProject}:{}),...(i?{view:'knowledge'}:{})})
function remember(){
 history.replaceState({...history.state,filters:{...filters},scroll:scrollY,tab},'',location.href)
}
function clearView(){
 ++detailRequest
 if($('modal').open)$('modal').close()
 focusRun=null;events=[]
}
function route(){
 clearView()
 const p=params()
 if(!atDetail()&&(p.get('project')||'')!==selectedProject){location.reload();return}
 tab=p.get('view')==='knowledge'?2:0
 Object.assign(filters,history.state?.filters||{})
 render()
 window.scrollTo(0,history.state?.scroll||0)
}
history.scrollRestoration='manual'
addEventListener('popstate',route)
function viewDemand(t,stage){
 if(!t)return
 const switching=atDetail()
 if(!switching)remember()
 history[switching?'replaceState':'pushState']({listProject:selectedProject,returnTo:switching?history.state?.returnTo:tab,filters:{...filters}},'',detailURL(t))
 clearView();tab=0;render(stage);window.scrollTo(0,0)
}
function listBack(){
 if(history.state?.returnTo!=null)history.back()
 else go(0,true)
}
function go(i,clear=false){
 if(!atDetail())remember()
 clearView()
 if(i===0)selectedProject=''
 if(clear)for(const k in filters)filters[k]=''
 tab=i
 history.pushState({tab,filters:{...filters}},'',listURL(i))
 render();window.scrollTo(0,0)
}
function chooseDemand(event,index){
 if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
 event.preventDefault()
 viewDemand(current[index])
}
function scopePicker(){return `${projects.length?`<select aria-label="切换项目" class="ctrl scope" onchange="location.assign('/?'+new URLSearchParams({project:this.value,view:tab?'knowledge':'overview'}))" ><option value="">全部项目</option>${projects.map(v=>`<option ${v===selectedProject?'selected':''}>${esc(v)}</option>`).join('')}</select>`:''}`}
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
 return `<section class="box demand-list spacer"><div class="line panelhead"><div class="flex"><h2>需求列表</h2><span class="count">${groups.size}</span></div><small>按最近更新排序</small></div>
 <div class="demand-grid demand-labels"><span>需求名称</span><span>${scopePicker()}</span><span>当前节点</span><span>需求开始时间</span><span>需求结束时间</span><span>工作耗时</span><span>交付耗时</span><span>最近更新</span><span>操作</span></div>
 ${[...groups.values()].map(({t,i})=>{
 const jobs=orderJobs(jobsByKey.get(demandKey(t))),latest=jobs[0],timing=demandTiming(jobs)
 const name=heading(jobs.find(j=>j.sessionTitle)||latest)
 return `<a class="demand-grid demand-entry" href="${esc(detailURL(t))}" onclick="chooseDemand(event,${i})">
 <div class="demand-name"><span><b title="${esc(name)}">${esc(name)}</b><small>${jobs.length} 次执行</small></span></div>
 <span class="demand-project">${esc(t.project)}</span>
 <div class="where"><strong>S${latest.stage} · ${full[latest.stage]}</strong>${badge(latest.state,statsFor(latest,latest.stage))}</div>
 <time data-name="开始">${stamp(timing.start)}</time><time data-name="结束">${timing.finish?stamp(timing.finish):'—'}</time>
 <span data-name="工作耗时">${timing.work}</span><span data-name="交付耗时">${timing.delivery}</span>
 <time data-name="更新">${stamp(latest.occurred)}</time><span class="action">详情 ›</span></a>`
 }).join('')||blank(all.length?'没有符合筛选条件的需求。':'尚未收到 BuildFlow 技能上报的执行记录。')}</section>`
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
 const backText=history.state?.returnTo===2?'返回项目知识库':'返回需求列表'
 const back=`<button class="link demand-back" onclick="listBack()">← ${backText}</button>`
 if(!anchor){
  window.buildFlowGraph(null,[])
  $('app').innerHTML=back+blank('找不到该需求。')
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
  fromLabel:`${full[x.fromStage]} · 第 ${x.fromAttempt} 轮`,toLabel:`${full[x.stage]} · 第 ${x.attempt} 轮`
 }))).sort((a,b)=>b.occurred-a.occurred)
 const metrics=[
  ['最近节点','S'+t.stage,full[t.stage]],
  ['已上报节点',stages.filter(d=>d.attempt).length,'共 '+full.length+' 个阶段'],
  ['Trace 已关联',stages.filter(d=>d.trace).length,'按已关联节点统计'],
  ['重开',returns.length+' 次','跨节点 '+returns.filter(x=>x.stage!==x.fromStage).length+' 次'],
  ['工作耗时',timing.work,'执行区间去重，不含等待'],
  ['交付耗时',timing.delivery,'从首次开始到最近进度']]
 const session=jobs.map(j=>linkFor(j,'Session')).find(Boolean)
 $('app').innerHTML=`<div class="line breadcrumb">${back}<small>${esc(anchor.project)} / 需求详情</small></div>
 <div class="demand-title"><h1 title="${esc(name)}">${esc(name)}</h1>${badge(t.state,statsFor(t,t.stage))}
 <div class="run-summary">
 <button class="ctrl" onclick="refresh()">刷新</button>
 ${session?`<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(session)}">Langfuse Session ↗</a>`:''}</div></div>
 <div class="detail-sub"><a class="link" href="/?view=knowledge&project=${encodeURIComponent(anchor.project)}">项目知识库 ↗</a>
 ${signoff?`<span>本人签收 <b>${esc(signed(signoff))}</b></span>`:''}</div>
 ${failed?'<p role="alert">同步异常，显示上次读取的记录。</p>':''}
 ${jobs.some(j=>j.missing||j.clockError)?'<p class="missing">事件缺失或时间异常，部分耗时不可用。</p>':''}
 <div class="box demand-metrics">${metrics.map(([key,value,desc])=>`<div><small>${key}</small><b>${value}</b><small>${desc}</small></div>`).join('')}</div>
 <div id="runGraph" hidden></div><div id="runNotice" role="status"></div>`
 const sequence=jobs.flatMap((r,index)=>(r.timeline||[]).map(e=>({...e,index,time:stamp(e.occurred),label:statusLabel(e.state)}))).sort((a,b)=>b.occurred-a.occurred)
 window.buildFlowGraph($('runGraph'),[{inline:true,key:demandKey(t),returns,sequence,time:stamp(t.occurred),stage:demandStage,stages}])
 if(initialStage!=null)demandStage(initialStage,undefined,jobs.indexOf(anchor))
}
async function loadDemand(t,stage,attempt){
 const serial=++detailRequest
 $('runNotice').textContent='正在读取阶段资料…'
 try{
  const data=await pages('/v1/runs/'+t.device+'/'+t.run,'events',t.project)
  if(serial!==detailRequest||!atDetail())return
  focusRun=t;events=data.filter(e=>e.payload.kind!=='trace').map(({payload,...e})=>({...e,...payload}))
  $('runNotice').textContent=''
  phase(stage,attempt)
 }catch{
  if(serial!==detailRequest||!$('runNotice'))return
  $('runNotice').innerHTML='无法读取阶段资料。<button class="link" id="retryStage">重试</button>'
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
const returnSource=x=>({human:'人工反馈',ai:'AI 评审',unknown:'来源未记录'})[x.source]
const returnCause=x=>x.reasonCode==='review'?'评审未通过':x.reasonCode==='rejected'?'用户未通过验收':x.reasonCode==='addition'?'需求追加':reasons[x.reasonCode]||'原因未记录'
const verified=d=>/^https:\/\/[a-z0-9-]+\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(d.url||'')&&(!d.sync||d.sync==='verified')
function material(d){
 const text=esc(d.title||(d.project+' · '+(docs[d.doc]||'文档')))
 if(!verified(d))
 return `<div class="artifact">${text} · ${d.sync==='failed'?'同步失败':'待核验'}</div>`
 return `<a class="artifact" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer"><span class="square" ${paint(0)}>${I('book')}</span><div><b>${text}</b><small>${d.version?'v'+d.version+' · ':''}已核验</small></div><span class="link">打开飞书 ${I('right',14)}</span></a>`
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
  if(!groups.has(key))groups.set(key,{baseline,project:k.project,product:k.product,title:baseline?'应用知识库':t?.sessionTitle||'交付复盘',items:[]})
  const group=groups.get(key)
  if(!group.items.some(x=>x.url===k.url&&x.summary===k.summary))group.items.push({...k,i,t})
 }
 const renderItem=(k,base)=>`<div class="kb-note"><p>${esc(k.summary)}</p><div class="line"><div class="flex">
 ${base?`<b>版本 v${k.version}</b>`:k.t?`<button class="link" onclick="sourceRun(${k.i})">来源需求</button>`:''}
 <small>${stamp(k.occurred)}</small></div>
 ${verified(k)?`<a class="link" referrerpolicy="no-referrer" rel="noopener noreferrer" href="${esc(k.url)}" target="_blank">飞书原文 ↗</a>`:''}</div></div>`
 return [...groups.values()].sort((a,b)=>Number(b.baseline)-Number(a.baseline)).map(g=>{
  const items=g.items.filter(k=>[g.project,g.title,k.summary].join(' ').toLowerCase().includes(match))
  if(!items.length)return ''
  if(g.baseline)items.sort((a,b)=>b.version-a.version)
  const [first,...older]=items
  return `<article class="kb-row"><div class="kb-head"><small>${esc(g.project)} · ${esc(g.product.toUpperCase())} 端</small><b>${esc(g.title)}</b></div>
   ${renderItem(first,g.baseline)}
   ${older.length?`<details><summary>${g.baseline?'历史版本':'更早复盘'} · ${older.length}</summary>${older.map(k=>renderItem(k,g.baseline)).join('')}</details>`:''}</article>`
 }).join('')||blank(knowledge.some(k=>!selectedProject||k.project===selectedProject)?'没有匹配的项目知识':'本项目暂无已归档的知识条目。')
}
function library(){
 return `<section class="box kb"><div class="kb-toolbar"><label class="ctrl search">${I('search')}<input aria-label="搜索项目知识" placeholder="搜索项目知识" value="${esc(knowledgeQuery)}" oninput="knowledgeQuery=this.value;$('entries').innerHTML=knowledgeRows()"></label>
 <select class="ctrl" aria-label="知识产品类型" onchange="lineOfBusiness=this.value;$('entries').innerHTML=knowledgeRows()">${[['','所有产品类型'],['b','B 端'],['c','C 端']].map(([v,n])=>`<option value="${v}" ${lineOfBusiness===v?'selected':''}>${n}</option>`).join('')}</select></div><div id="entries">${knowledgeRows()}</div></section>`
}
function sourceRun(i){
 const k=knowledge[i],t=all.find(t=>t.project===k.project&&t.run===k.run&&t.device===k.device)
 if(t)viewDemand(t,8)
}
function stageCard(t,name,i){
 const status=stepStatus(t,i),data=t.stageStats?.[i]
 const card={name,status,label:status==='done'?'已完成':statusLabel(status,statsFor(t,i))}
 if(!data)return card
 const docs=materials.filter(d=>d.project===t.project&&d.run===t.run&&d.device===t.device&&d.stage===i&&d.attempt===data.attempt&&d.sync==='verified'&&verified(d))
 const version=Math.max(0,...docs.map(d=>Number(d.version)||0))
 return {...card,docs:docs.length,attempt:data.attempt,version,trace:linkFor(t,'Trace')}
}
function render(initialStage){
 topBar()
 if(atDetail()&&loaded){renderDemand(initialStage);return}
 document.title='BuildFlow · '+(tab?'项目知识库':'需求列表')
 const toolbar=`<div class="tools tabletools"><div class="fuzzy" id="demandBox"></div>${option('stage','全部节点',full.map((s,i)=>[String(i),'S'+i+' · '+s]))}${option('state','全部状态',Object.entries(labels).slice(0,7))}${option('range','全部时间',[['today','今天'],['week','近 7 天']])}
 <label class="ctrl search">${I('search')}<input id="query" type="search" aria-label="搜索项目、Trace、Session 或执行编号" placeholder="项目、Trace、Session、编号" value="${esc(filters.query)}" oninput="search(this)"></label><button class="link" onclick="go(tab,true)">重置</button></div>`
 $('app').innerHTML=`<div class="line titlebar"><div class="flex"><h1>${(tab?'项目知识库':'需求交付')}</h1>${tab?scopePicker():''}</div><button class="ctrl" onclick="refresh()">${I('pulse')}${lastUpdate?'更新于 '+stamp(lastUpdate):'刷新'}</button></div>
 ${failed?'<p role="alert" class="hint" style="--color:#b67707;--tint:#fff3df">暂时无法读取执行状态。仅保留上次成功同步的数据。</p>':''}
 ${!loaded?blank(failed?'请稍后重试':'正在读取个人工作区…'):tab===2?library():toolbar+'<div id="filteredRuns"></div>'}
 <div class="foot">BuildFlow · 仅记录明确启用的技能任务 · 每 5 秒刷新</div>`
 window.buildFlowGraph(null,[])
 if(loaded&&tab!==2)bindFilters()
}
const demandKey=t=>t.sessionId||t.project+'/'+t.device+'/'+t.run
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
  current=visible.filter(t=>{
   const latest=recent.get(demandKey(t))
   return (!filters.stage||String(latest.stage)===filters.stage)&&latest.occurred>=lower&&(!filters.state||latest.state===filters.state)&&demandHits.has(demandKey(t))&&
   [t.project,t.run,t.traceId,t.previousRun,t.sessionId,t.sessionTitle].join(' ').toLowerCase().includes(filters.query.toLowerCase().trim())})
  $('filteredRuns').innerHTML=demandList()+qualityPanel()
 }
 filterBox('demand','需求',demands,filters,applyFilters)
 applyFilters()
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
 const unchanged=loaded&&!failed&&next===snapshot
 lastUpdate=Date.now()
 if(unchanged){const btn=document.querySelector('.titlebar button');if(btn)btn.innerHTML=I('pulse')+'更新于 '+stamp(lastUpdate);return}
 all=await Promise.all(runs.map(withTrace));snapshot=next;materials=m;knowledge=k;projects=names;loaded=true;failed=false
 }catch{failed=true}finally{busy=false}
 render()
}
function show(title,html){
 const modal=$('modal')
 modal.className='drawer'
 modal.innerHTML=`<div class="line"><h2 id="dialogtitle">${title}</h2><button aria-label="关闭" class="x" onclick="this.closest('dialog').close()">${I('x')}</button></div>${html}`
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
 return '<p class="minor">'+name+' · '+[0,1,2,3].map(i=>'第'+(i+1)+'项'+(mask&(1<<i)?'通过':'未通过')+(weights?.[i]?'（'+Number(weights[i])+' 分）':'')).join(' · ')+'</p>'
}
function ruleTable(row,review){
 if(!row?.criteria)return ''
 const verdict=(mask,i)=>mask==null?'未评':mask&(1<<i)?'通过':'未通过'
 return reportTable(['评估标准','权重','自动','独立评审'],row.criteria.map((name,i)=>[
  name,row.weights[i]+' 分',verdict(row.checks,i),verdict(review?.reviewerChecks,i)]))
}
function versions(row,score){
 if(!row)return ''
 const values=[({langfuse:'Langfuse 在线',local:'本地备份',cache:'缓存快照'}[row.resourceSource]||(row.rubricVersion===0?'本地备份':'')),row.rootVersion!=null&&'主技能 v'+row.rootVersion,row.product&&row.product.toUpperCase()+' 端',row.skillVersion!=null&&'技能 v'+row.skillVersion,
  row.promptVersion!=null&&'模板 v'+row.promptVersion,row.rubricVersion!=null&&'评估标准 '+(row.rubricVersion?'v'+row.rubricVersion:'本地备份'),
  score?.threshold!=null&&'达标线 '+score.threshold]
 return values.filter(Boolean).join(' · ')
}
function originNote(rows){
 const first=rows[0]
 if(!first)return ''
 const link=focusRun.returns?.find(r=>r.stage===first.stage&&r.attempt===first.attempt)
 if(link)return `<p class="minor">${returnSource(link)} · ${returnCause(link)} · 来自${full[link.fromStage]}第 ${link.fromAttempt} 轮${link.inferred?'（路径按顺序推断）':''}</p>`
 const explicit=rows.find(e=>e.fromStage!=null&&e.fromAttempt!=null)
 const prev=events.slice(0,events.indexOf(first)).findLast(e=>e.kind==='stage')
 const actions={retry:'重试',return:'回退',repeat:'再次执行',addition:'需求追加',revision:'需求修订'}
 const inferred=prev?.stage===first.stage?(prev.state==='failed'?'重试':'再次执行'):prev?.stage>first.stage?'回退':null
 const action=explicit?actions[explicit.changeCode]:inferred
 if(!action)return ''
 return `<p class="minor">${action} · ${full[explicit?.fromStage??prev.stage]} · 第 ${explicit?.fromAttempt??prev.attempt} 轮${explicit?'':'（按事件顺序推断）'}</p>`
}
function assessment(row,score,review,item){
 const rules=ruleTable(score,review)||(checkResults('自动检查',score?.checks,score?.weights)+checkResults('独立评审',review?.reviewerChecks,score?.weights))
 const info=versions(row,score)
 const edits=item?.changes.map(c=>`${scoreReason[c.reason]||'复评'}${c.delta==null?'':(c.delta>0?' +':' ')+c.delta}`).join(' · ')
 const adjusted=edits||item?.points?`<p>${esc(edits)}${item.points?' 归因扣分 '+item.points:''}${item.adjusted!=null?' · 调整后 '+item.adjusted+' 分':''}</p>`:''
 const details=rules+(info?`<p class="minor">${esc(info)}</p>`:'')
 if(!score&&!review&&!adjusted&&!details)return ''
 return `<section class="node-review">
 ${score?`<p>自动检查 <b>${score.quality} / 100</b></p>`:''}
 ${review?`<p>独立评审 <b>${review.reviewerPassed?'已通过':'需要修改'} · ${review.reviewerScore} / 100</b></p>`:''}
 ${adjusted}${details?`<details><summary>评估标准与版本</summary>${details}</details>`:''}</section>`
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
 const skip={local:'本机交付',declined:'决定不发布',deferred:'暂缓发布'}[item?.skipReason]
 const decision={accepted:'用户已接受',rejected:'用户已拒绝',authorized:'已授权私有发布'}[item?.decision]
 const result=skip||decision
 const sources=jobs.map((r,k)=>({r,k})).filter(({r})=>r.stageStats?.[i]||r.evidence?.includes(i)||jobId(r)===jobId(focusRun))
 const trace=linkFor(focusRun,'Trace')
 const outgoing=focusRun.returns?.filter(r=>r.fromStage===i&&r.fromAttempt===n)||[]
 const index=jobs.findIndex(j=>jobId(j)===jobId(focusRun))
 show('S'+i+' · '+full[i],`<div class="node-info">
 ${index>0?`<p class="minor">历史执行 · ${esc(focusRun.project)} · ${stamp(focusRun.started??focusRun.occurred)}</p>`:''}
 ${sources.length>1?`<label class="history-picker">历史执行<select class="ctrl" aria-label="节点历史执行" onchange="demandStage(${i},undefined,Number(this.value))">${sources.map(({r,k})=>`<option value="${k}" ${jobId(focusRun)===jobId(r)?'selected':''}>${esc(r.project)} · ${stamp(r.started||r.occurred)} · 第 ${jobs.length-k} 次</option>`).join('')}</select></label>`:''}
 ${trace&&latest?`<a href="${esc(trace)}" target="_blank" rel="noopener noreferrer" class="link">本次执行 Trace ↗</a>`:''}
 ${attempts.length>1?`<div class="rounds">${attempts.map(a=>`<button class="${a===n?'chosen':''}" aria-pressed="${a===n}" onclick="phase(${i},${a})">第 ${a} 轮</button>`).join('')}</div>`:''}
 ${status==='stale'?'<p class="missing">需求已修订，本阶段需要重新确认。</p>':''}
 ${!latest?`<p class="minor">${status==='idle'?'本阶段尚未开始':'未采集到本阶段的执行记录'}</p>`:
 `<div class="phase-state"><b ${paint(pal[latest.state]??5)}>${esc(reason(latest))}</b>
 ${measured(ms)?`<span>本轮耗时 ${elapsed(ms,start)}</span>`:''}${wait!=null?`<span>已等待 ${elapsed(null,wait)}</span>`:''}</div>`}
 ${originNote(rows)}
 ${outgoing.map(r=>`<div class="node-return">${returnSource(r)} · ${returnCause(r)}<button class="link" onclick="demandStage(${r.stage},${r.attempt},${index})">查看${full[r.stage]}第 ${r.attempt} 轮 →</button></div>`).join('')}
 ${rows.length?`<section class="node-log"><h3>执行记录</h3>${rows.map(e=>`<div><time>${stamp(e.occurred)}</time><span>${esc(reason(e))}</span></div>`).join('')}</section>`:''}
 ${result?`<p>${esc(result)}</p>`:''}
 ${links.length?`<section><h3>交付产物</h3>${links.map(material).join('')}</section>`:latest?'<section><h3>交付产物</h3><p class="minor">本轮暂无产物记录</p></section>':''}
 ${i===6&&latestAttempt&&q.cases.length?`<p class="test-result">本次执行 · 用例通过 ${q.passed}/${q.cases.length}${q.recovered?' · 复测恢复 '+q.recovered+' 项':''}</p>`:''}
 ${assessment(latest&&stats?.attempt===n?{...stats,...latest}:latest,score,review,item)}
 ${proofs.length?`<p class="minor">历史资料 · ${stamp(proofs.at(-1).committed)}，不能据此确认本轮执行结果或耗时。</p>`:''}
 ${related.length?'<section><h3>项目参考资料</h3>'+related.map(material).join('')+'</section>':''}
 </div>`)
}
if(params().get('view')==='records'&&!atDetail())history.replaceState(history.state,'',listURL(0))
tab=params().get('view')==='knowledge'?2:0
if(history.state?.filters)Object.assign(filters,history.state.filters)
render();refresh()
setInterval(tick,1000)
setInterval(()=>{if(!document.hidden&&!$('modal').open&&!['INPUT','SELECT'].includes(document.activeElement.tagName))refresh()},5000)
