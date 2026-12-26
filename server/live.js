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
function observation(t){
 const links=[['Trace',t.traceUrl,t.traceId],['Session',t.sessionUrl,t.sessionId]].map(([name,url,id])=>{
  const path=/^https:\/\/jp\.cloud\.langfuse\.com\/project\/[\w-]{1,80}\/(traces|sessions)\/(bf-[0-9a-f]{32}|[0-9a-f]{32})$/.exec(url)
  if(!path||path[1]!==name.toLowerCase()+'s'||path[2]!==id)return ''
  return `<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Langfuse ${name} <span aria-hidden="true">↗</span></a>`
 }).join('')
 return `<div class="observations"><div class="line"><b>执行总耗时 ${elapsed(t.elapsedMs,clockStart(t))}</b><small>含等待与重试</small></div>
 <div class="flex">${links||(t.traceId?'<small>Langfuse · 未确认上报</small>':'<small>Langfuse · 未采集</small>')}</div></div>`
}
const labels={running:'执行中',waiting:'等待中',done:'阶段完成',failed:'异常',skipped:'已跳过',completed:'已完成',superseded:'需求修订',unknown:'未采集',evidence:'有历史资料',idle:'未开始',stale:'待重新确认'}
const pal={running:0,waiting:1,done:2,failed:3,skipped:4,completed:2,superseded:4,unknown:5,evidence:0,idle:5,stale:1}
const reasons={approval:'等待授权',requirements:'需求待确认',prototype:'原型待确认',test:'测试未通过',build:'构建异常',timeout:'执行超时',deployment:'部署异常',interrupted:'执行中断',review:'待复核',rejected:'用户未通过',revision:'需求修订',dependency:'依赖不可用'}
const modes={quick:'快速',standard:'标准',professional:'专业'}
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
const runLabel=t=>statusLabel(t.state,statsFor(t,t.stage))
const badge=(s,data)=>`<span class="pill" ${paint(pal[s]??5)}><i class="dot"></i>${statusLabel(s,data)}</span>`
const blank=t=>`<div class="empty">${t}</div>`
const filters={demand:'',machine:'',demandKey:'',machineKey:'',state:'',range:'',query:''}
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
 $('bar').innerHTML=`<div class="flex"><button class="logo" onclick="go(0,true)"><!--BRAND--></button><nav>${['执行概览','执行记录','项目知识库'].map((s,i)=>`<button class="navbtn ${tab===i?'active':''}" onclick="go(${i})">${I(['grid','list','book'][i])}${s}</button>`).join('')}</nav></div><div class="flex"><a class="demo" href="/demo">交互原型</a><span class="avatar">${I('monitor')}</span></div>`
}
const option=(k,label,opts)=>`<select class="ctrl" aria-label="${label}" onchange="filters.${k}=this.value;render()"><option value="">${label}</option>${opts.map(([v,t])=>`<option value="${esc(v)}" ${filters[k]===v?'selected':''}>${esc(t)}</option>`).join('')}</select>`
const sameDemand=(a,b)=>demandKey(a)===demandKey(b)
const heading=t=>t.sessionTitle||(t.sessionId?'需求 '+t.sessionId.slice(3,11):t.project+' · '+t.run.slice(0,8))
const params=()=>new URLSearchParams(location.search)
const atDetail=()=>params().has('run')
const detailURL=t=>'/?'+new URLSearchParams({project:t.project,device:t.device,run:t.run})
const listURL=i=>'/?'+new URLSearchParams({...(selectedProject?{project:selectedProject}:{}),...(i?{view:i===1?'records':'knowledge'}:{})})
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
 tab=p.get('view')==='records'?1:p.get('view')==='knowledge'?2:0
 Object.assign(filters,history.state?.filters||{})
 render()
 window.scrollTo(0,history.state?.scroll||0)
}
history.scrollRestoration='manual'
addEventListener('popstate',route)
function selectExecution(i){viewDemand(all[Number(i)])}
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
// /v1/runs has one cumulative measurement per execution. Never sum stage snapshots.
function demandUsage(t){
 const distinct=new Map()
 for(const row of all){
  if(!sameDemand(t,row))continue
  const key=row.project+'/'+row.device+'/'+row.run
  const old=distinct.get(key)
  if(!old||old.occurred<row.occurred)distinct.set(key,row)
 }
 const rows=[...distinct.values()],reported=rows.filter(r=>Number.isSafeInteger(r.tokens)&&r.tokens>=0)
 const total=reported.reduce((sum,r)=>sum+BigInt(r.tokens),0n)
 return {count:rows.length,value:reported.length?total.toLocaleString('zh-CN'):'未知',
   note:reported.length&&reported.length<rows.length?'已报 '+reported.length+'/'+rows.length+' 次':''}
}
function demandList(){
 const groups=new Map()
 current.forEach((t,i)=>{
  const key=demandKey(t)
  if(!groups.has(key))groups.set(key,{t,i})
 })
 return `<section class="box demand-list spacer"><div class="line panelhead"><div class="flex"><h2>需求列表</h2><span class="count">${groups.size}</span></div><small>${current.length} 次执行 · 按最近活动排序</small></div>
 <div class="demand-grid demand-labels"><span>需求 / 设备</span><span>项目</span><span>最近状态</span><span>阶段进度</span><span>本次耗时</span><span>需求 Token</span><span>最近活动</span></div>
 ${[...groups.values()].map(({t,i})=>{
 const {count,value,note}=demandUsage(t)
 return `<a class="demand-grid demand-entry" href="${esc(detailURL(t))}" onclick="chooseDemand(event,${i})">
 <div class="demand-name"><span class="square" ${paint(pal[t.state])}>${I('terminal',19)}</span><span><b title="${esc(heading(t))}">${esc(heading(t))}</b><small>${esc(t.device)} · ${count} 次执行</small></span></div>
 <span class="demand-project">${esc(t.project)}</span>
 <div>${badge(t.state,statsFor(t,t.stage))}</div>
 <div class="demand-progress"><span>${full[t.stage]} ${t.missing?' · 缺少事件':''}</span><div>${full.map((name,j)=>`<i title="${name} · ${labels[stepStatus(t,j)]}" ${paint(pal[stepStatus(t,j)]??5)}></i>`).join('')}</div></div>
 <div class="demand-elapsed"><small>耗时 </small>${elapsed(t.elapsedMs,clockStart(t))}</div>
 <div class="demand-tokens"><span>Token </span>${value}${note?'<small>'+note+'</small>':''}</div>
 <time>${stamp(t.occurred)}</time>${I('right',18)}</a>`
 }).join('')||blank(all.length?'没有符合筛选条件的需求。':'尚未收到 BuildFlow 技能上报的执行记录。')}</section>`
}
function renderDemand(initialStage){
 const p=params(),t=all.find(x=>x.project===p.get('project')&&x.device===p.get('device')&&x.run===p.get('run'))
 const backText=['返回需求列表','返回执行记录','返回项目知识库'][history.state?.returnTo]||'返回需求列表'
 const back=`<button class="link demand-back" onclick="listBack()">‹ ${backText}</button>`
 if(!t){
  window.buildFlowGraph(null,[])
  $('app').innerHTML=back+blank('当前项目中没有这条执行记录。')
  return
 }
 const others=all.filter(d=>sameDemand(t,d)),usage=demandUsage(t)
 document.title=heading(t)+' · BuildFlow'
 $('app').innerHTML=`<div class="line breadcrumb">${back}<small>${esc(t.project)} / 需求详情</small></div>
 <div class="line demand-title"><h1>${esc(t.sessionTitle||"需求详情")}</h1><label class="flex">切换执行<select class="ctrl run-select" aria-label="切换执行" onchange="selectExecution(this.value)">${others.map(r=>`<option value="${all.indexOf(r)}" ${r===t?'selected':''}>${esc(r.project)} · ${esc(r.run.slice(0,9))} · ${runLabel(r)} · ${stamp(r.occurred)}</option>`).join('')}</select></label></div>
 ${failed?'<p role="alert">同步异常，显示上次读取的记录。</p>':''}
 <div id="delivery"></div><div id="runGraph" hidden></div><section id="runBody" class="box spacer">${blank('正在读取本轮详情…')}</section>`
 window.buildFlowGraph($('runGraph'),[{inline:true,key:t.project+'/'+t.device+'/'+t.run,name:heading(t),trace:t.device+' · '+t.run.slice(0,9),
  status:t.state,label:runLabel(t),index:t.stage,time:stamp(t.occurred),tokens:usage.value+(usage.note?' · '+usage.note:''),
  elapsed:clockValue(t.elapsedMs,clockStart(t)),clockStart:clockStart(t),
  stage:n=>{if(focusRun===t)phase(n);else loadDemand(t,n)},detail:()=> $('runBody').scrollIntoView(),
  stages:full.map((name,n)=>stageCard(t,name,n))}])
 loadDemand(t,initialStage)
}
async function loadDemand(t,stage){
 const serial=++detailRequest
 try{
  const data=await pages('/v1/runs/'+t.device+'/'+t.run,'events',t.project)
  if(serial!==detailRequest||!atDetail())return
  focusRun=t;events=data.filter(e=>e.payload.kind!=='trace').map(({payload,...e})=>({...e,...payload}))
  $('delivery').innerHTML=deliveryShelf(t)
  $('runBody').innerHTML=overviewBody()
  if(stage!=null)phase(stage)
 }catch{if(serial===detailRequest&&$('runBody'))$('runBody').innerHTML=blank('无法读取此记录，请刷新重试。')}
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
function pipeline(t,j){
 return `<div class="steps">${steps.map((name,i)=>{
  const s=stepStatus(t,i),title=statusLabel(s,statsFor(t,i))
  const line=['done','completed'].includes(s)?'--next:#74cdb9;':''
  const prev=['done','completed'].includes(t.steps[i-1])?'--track:#74cdb9;':''
  return `<button class="step" style="${line+prev}" aria-label="${full[i]} · ${title}" title="${full[i]} · ${title}" onclick="openRun(${j},${i})"><span class="node ${['idle','unknown'].includes(s)?'wait':i===t.stage?'current':''}" ${paint(pal[s])}>${['idle','unknown'].includes(s)?'':s==='evidence'?I('book',14):s==='skipped'?'–':s==='superseded'?'↶':I(['dots','pause','check','alert'][pal[s]],14,3)}</span><label>${i===4?'用例':name}</label></button>`
 }).join('')}</div>`
}
function runTable(){
 return `<section id="runTable" class="box spacer"><div class="line panelhead"><div class="flex"><h2>${tab?'执行记录':'任务进度'}</h2><span class="count">${current.length}</span></div><small>点击节点查看阶段详情</small></div>
 <div class="scroll"><div class="grid thead"><span>需求 / 执行编号</span><span>当前状态</span><div class="steps">${steps.map(n=>`<span>${n}</span>`).join('')}</div><span class="time">总耗时</span></div>
 ${current.map((t,j)=>`<div class="grid row"><button class="project openTrace" onclick="openRun(${j})"><span class="tile square" ${paint(pal[t.state])}>${I('terminal',19)}</span><div><b title="${esc(heading(t))}">${esc(heading(t))}</b><small title="${esc(t.run)}">${esc(t.project)} · ${esc(t.device)} · ${esc(t.run.slice(0,9))}</small>${tab?`<small>${stamp(t.occurred)}</small>`:''}</div></button>
 <div>${badge(t.state,statsFor(t,t.stage))}${t.missing?`<small class="missing">缺 ${t.missing} 条</small>`:''}</div>${pipeline(t,j)}<span class="time">${elapsed(t.elapsedMs,clockStart(t))}</span><button class="end" aria-label="执行详情" onclick="openRun(${j})">${I('right')}</button></div>`).join('')||blank(all.length?'没有符合筛选条件的执行。':'尚未收到 BuildFlow 技能上报的执行记录。')}</div></section>`
}
const verified=d=>/^https:\/\/[a-z0-9-]+\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(d.url||'')&&(!d.sync||d.sync==='verified')
function material(d){
 const text=esc(d.title||(d.project+' · '+(docs[d.doc]||'文档')))
 if(!verified(d))
 return `<div class="artifact">${text} · ${d.sync==='failed'?'同步失败':'待核验'}</div>`
 return `<a class="artifact" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer"><span class="square" ${paint(0)}>${I('book')}</span><div><b>${text}</b><small>${full[d.stage]} · ${d.run?esc(d.run.slice(0,8))+' · ':''}${d.version?'v'+d.version+' · ':''}已核验</small></div><span class="link">打开飞书 ${I('right',14)}</span></a>`
}
function knowledgeRows(){
 const results=knowledge.map((k,i)=>({...k,i})).filter(k=>(!lineOfBusiness||lineOfBusiness===k.product)&&(k.project+' '+k.summary).toLowerCase().includes(knowledgeQuery.toLowerCase().trim()))
 return results.map(k=>`<article class="kb-row"><div class="line"><b>${esc(k.project)} · ${esc(k.product.toUpperCase())} 端 · 交付复盘</b><small>${stamp(k.occurred)}</small></div>
 <p>${esc(k.summary)}</p><div class="line"><button class="link" onclick="sourceRun(${k.i})">来源需求 · ${esc(k.run.slice(0,9))}</button>
 <a class="link" referrerpolicy="no-referrer" rel="noopener noreferrer" href="${esc(k.url)}" target="_blank">飞书原文 ↗</a></div></article>`).join('')||blank(knowledge.length?'没有匹配的项目知识':'本项目暂无已归档的知识条目。完成交付复盘并启用知识同步后，条目会显示在这里。')
}
function library(){
 return `<section class="box kb"><div class="kb-toolbar"><label class="ctrl search">${I('search')}<input aria-label="搜索项目知识" placeholder="搜索项目知识" value="${esc(knowledgeQuery)}" oninput="knowledgeQuery=this.value;$('entries').innerHTML=knowledgeRows()"></label>
 <select class="ctrl" aria-label="知识产品类型" onchange="lineOfBusiness=this.value;$('entries').innerHTML=knowledgeRows()">${[['','所有产品类型'],['b','B 端'],['c','C 端']].map(([v,n])=>`<option value="${v}" ${lineOfBusiness===v?'selected':''}>${n}</option>`).join('')}</select></div><div id="entries">${knowledgeRows()}</div></section>`
}
function sourceRun(i){
 const k=knowledge[i],t=all.find(t=>t.project===k.project&&t.run===k.run&&t.device===k.device)
 if(t)openRun(-1,8,t)
}
function stageCard(t,name,i){
 const status=stepStatus(t,i),data=t.stageStats?.[i]
 const card={name,compact:['初始','需求','原型','设计','用例','编码','验证','发布','归档'][i],status,label:statusLabel(status,statsFor(t,i))}
 if(!data)return card
 if(status==='stale')return {...card,attempt:data.attempt,version:'旧需求 v'+data.requirementVersion}
 const {ms,start}=stageTiming(t,{...data,state:status,stage:i})
 const docs=materials.filter(d=>d.project===t.project&&d.run===t.run&&d.device===t.device&&d.stage===i&&d.attempt===data.attempt&&d.sync==='verified'&&verified(d)).length
 return {...card,docs,attempt:data.attempt,elapsed:clockValue(ms,start),clockStart:start,
  version:data.promptVersion!=null?'模板 v'+data.promptVersion:data.skillVersion!=null?'技能 v'+data.skillVersion:null,
  review:data.reviewerPassed==null||status==='superseded'?null:data.reviewerPassed?'评审通过':'评审未过',
  score:data.reviewerScore}
}
function render(initialStage){
 topBar()
 if(atDetail()&&loaded){renderDemand(initialStage);return}
 document.title='BuildFlow · '+['需求列表','执行记录','项目知识库'][tab]
 const toolbar=`<div class="tools tabletools"><div class="fuzzy" id="demandBox"></div><div class="fuzzy" id="machineBox"></div>${option('state','全部状态',Object.entries(labels).slice(0,7))}${option('range','全部时间',[['today','今天'],['week','近 7 天']])}
 <label class="ctrl search">${I('search')}<input id="query" type="search" aria-label="搜索项目、设备、Trace 或 Session" placeholder="Trace、Session 或执行编号" value="${esc(filters.query)}" oninput="search(this)"></label><button class="link" onclick="go(tab,true)">重置</button></div>`
 $('app').innerHTML=`<div class="line titlebar"><div class="flex"><h1>${['Codex 执行概览','执行记录','项目知识库'][tab]}</h1>${projects.length?`<select aria-label="切换项目" class="ctrl scope" onchange="location.assign('/?'+new URLSearchParams({project:this.value,view:['overview','records','knowledge'][tab]}))" ><option value="">全部项目</option>${projects.map(v=>`<option ${v===selectedProject?'selected':''}>${esc(v)}</option>`).join('')}</select>`:''}</div><button class="ctrl" onclick="refresh()">${I('pulse')}${lastUpdate?'更新于 '+stamp(lastUpdate):'刷新'}</button></div>
 ${failed?'<p role="alert" class="hint" style="--color:#b67707;--tint:#fff3df">暂时无法读取执行状态。仅保留上次成功同步的数据。</p>':''}
 ${!loaded?blank(failed?'请稍后重试':'正在读取个人工作区…'):tab===2?library():toolbar+'<div id="filteredRuns"></div>'}
 <div class="foot">BuildFlow · 仅记录明确启用的技能任务 · 每 5 秒刷新</div>`
 window.buildFlowGraph(null,[])
 if(loaded&&tab!==2)bindFilters()
}
const demandKey=t=>t.sessionId||t.project+'/'+t.device+'/'+t.run
let applyFilters=()=>{}
function bindFilters(){
 const visible=selectedProject?all.filter(t=>t.project===selectedProject):all
 const demands=groupOptions(visible.map(t=>[demandKey(t),heading(t),t.sessionId,t.run,t.traceId]))
 const devices=groupOptions(visible.map(t=>[t.device,t.device]))
 applyFilters=()=>{
  const midnight=new Date();midnight.setHours(0,0,0,0)
  const lower=filters.range==='today'?+midnight:filters.range==='week'?+midnight-6*86400000:0
  const demandHits=matchKeys(demands,'demand',filters),deviceHits=matchKeys(devices,'machine',filters)
  current=visible.filter(t=>t.occurred>=lower&&(!filters.state||t.state===filters.state)&&demandHits.has(demandKey(t))&&deviceHits.has(t.device)&&
   [t.project,t.run,t.traceId,t.device,t.previousRun,t.sessionId,t.sessionTitle].join(' ').toLowerCase().includes(filters.query.toLowerCase().trim()))
  $('filteredRuns').innerHTML=tab?recordsPanel():demandList()
 }
 filterBox('demand','需求',demands,filters,applyFilters)
 filterBox('machine','设备',devices,filters,applyFilters)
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
   get(scoped('/v1/materials',project)),selectedProject&&project!==selectedProject?[]:pages('/v1/knowledge','entries',project)])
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
const phasebar=(fn,i)=>`<div class="phasebar">${steps.map((s,j)=>`<button class="${j===i?'chosen':''}" onclick="${fn}(${j})">${s}</button>`).join('')}</div>`
let focusRun,events
function openRun(index,stage,t=current[index]){viewDemand(t,stage)}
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
 const current=end===events.findLast(e=>e.kind==='stage')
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
function runHistory(){
 const visits=[]
 for(const e of events){
  if(e.kind!=='stage')continue
  const last=visits.at(-1)?.at(-1)
  if(last?.stage!==e.stage||last.attempt!==e.attempt)visits.push([])
  visits.at(-1).push(e)
 }
 const name=e=>full[e.stage]+' · 第 '+e.attempt+' 轮'
 const changes={retry:'重试',return:'回退',repeat:'再次执行',addition:'需求追加',revision:'需求修订'}
 return `<h3 class="spacer">轮次与回退</h3><div class="history">${visits.map((rows,index)=>{
  const e=rows.at(-1),prev=visits[index-1]?.at(-1)
  const change=rows.find(r=>r.fromStage!=null&&r.fromAttempt!=null)
  const source=change?{stage:change.fromStage,attempt:change.fromAttempt}:prev
  const action=changes[change?.changeCode]||(prev?.stage===e.stage?(prev.state==='failed'?'重试':'再次执行'):prev?.stage>e.stage?'回退':null)
  const origin=source&&action?`<small>${action} · ${name(source)} → ${name(e)}${change?'':'（按事件顺序推断）'}</small>`:''
  const versions=new Map()
  for(const d of artifactsFor(e.stage,e.attempt).filter(verified)){
   if(!versions.has(d.doc))versions.set(d.doc,[])
   versions.get(d.doc).push('v'+d.version)
  }
  const files=[...versions].map(([doc,v])=>docs[doc]+' '+v.join(' → ')).join('、')
  const {ms,start}=attemptTiming(rows),{score,review}=grades(rows)
  const summary=[reason(e)===statusLabel(e.state,e)?'':reason(e),score?'质量 '+score.quality:'',review?'评审 '+review.reviewerScore:''].filter(Boolean).join(' · ')
  return `<button class="visit" onclick="phase(${e.stage},${e.attempt})"><span class="line"><b>${name(e)}</b>${badge(e.state,e)}</span>
   ${origin}${summary?`<small>${summary}</small>`:''}
   <span class="line"><small>${stamp(e.occurred)}</small><small>耗时 ${elapsed(ms,start)}</small></span>
   ${files?`<small>已核验 · ${files}</small>`:''}</button>`
 }).join('')}</div>`
}
function timeBreakdown(){
 const rows=events.filter(e=>e.kind==='stage')
 if(!rows.length||focusRun.missing||!measured(focusRun.elapsedMs))return ''
 const sum={running:0,waiting:0,gap:0}
 for(let i=0;i<rows.length;i++){
  const e=rows[i],next=rows[i+1]?.occurred??focusRun.asOf
  if(!measured(next)||next<e.occurred)return ''
  sum[['running','waiting'].includes(e.state)?e.state:'gap']+=next-e.occurred
 }
 const value=k=>elapsed(sum[k],active(focusRun)&&focusRun.state===k?focusRun.asOf-sum[k]:null)
 return '<div class="facts"><div><small>执行状态累计</small>'+value('running')+'</div><div><small>等待状态累计</small>'+value('waiting')+'</div><div><small>阶段与轮次间隔</small>'+value('gap')+'</div><div><small>有记录的阶段轮次</small>'+new Set(rows.filter(r=>r.state!=='skipped').map(r=>r.stage+':'+r.attempt)).size+'</div></div><small>按相邻事件之间的状态统计，执行状态包含工具耗时。</small>'
}
function checkResults(name,mask,weights){
 if(!Number.isInteger(mask))return ''
 return '<p class="minor">'+name+' · '+[0,1,2,3].map(i=>'第'+(i+1)+'项'+(mask&(1<<i)?'通过':'未通过')+(weights?.[i]?'（'+Number(weights[i])+' 分）':'')).join(' · ')+'</p>'
}
function releaseNote(item){
 if(!item)return ''
 const reason={local:'本机交付',declined:'决定不发布',deferred:'暂缓发布',unknown:'原因未记录'}[item.skipReason]
 return [reason&&'已跳过发布 · '+reason,item.decisionMs!=null&&'等待决策 '+duration(item.decisionMs)].filter(Boolean).join(' · ')
}
function deliveryShelf(t){
 const q=quality([t]),stage=n=>t.stageStats?.[n]?.state==='stale'?null:t.stageStats?.[n]
 const release=stage(7),bundle=stage(6)?.packageDigest,revision=stage(5)?.revision
 const item=q.items.find(e=>e.stage===7&&e.attempt===release?.attempt)
 const published=release?.state==='done'&&release.decision==='authorized'&&release.releaseVersion
 const url=published&&release.buildDigest&&/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site$/.test(release.releaseUrl)?release.releaseUrl:null
 const indexed=events.some(e=>e.kind==='knowledge'&&e.product===t.product)
 const verifiedDocs=full.flatMap((name,n)=>stage(n)?artifactsFor(n,stage(n).attempt).filter(verified):[])
 const summary=published?'本人私有站点 v'+release.releaseVersion:release?.state==='skipped'?'未上线 · 本机查看':release?.state==='waiting'?'待确认发布':'尚无发布回执'
 return '<section class="box deliveryShelf"><div class="line"><h2>本次交付</h2><b>'+esc(summary)+'</b></div>'+
 qFacts([['本人签收',signed(q.signoff)],['源码版本',revision||'未记录'],['交付包',bundle?'ZIP · 仅交付设备可取':'未登记'],
 ['知识归档',indexed?'OpenSpec 已归档 · 已索引':stage(8)?.state==='completed'?'归档完成 · 未见站点索引':'尚未归档']])+
 (releaseNote(item)?'<p>'+esc(releaseNote(item))+'</p>':'')+
 (url?'<a class="link" target="_blank" rel="noopener noreferrer" href="'+esc(url)+'">打开私有站点 ↗</a>':'')+
 (bundle||release?.buildDigest?'<details><summary>核对 SHA-256 摘要</summary>'+(bundle?'<p>交付包 · '+esc(bundle)+'</p>':'')+
 (release?.buildDigest?'<p>测试构建 · '+esc(release.buildDigest)+'</p>':'')+'</details>':'')+
 '<div class="receipts">'+(verifiedDocs.map(d=>'<a target="_blank" rel="noopener noreferrer" href="'+esc(d.url)+'">'+
 esc(d.stage===6?'验证报告':full[d.stage])+' · '+esc(docs[d.doc]||'文档')+' v'+d.version+' ↗</a>').join('')||'<small>暂无已核验的飞书产物</small>')+'</div>'+qualitySummary(t)+'</section>'
}
function ruleTable(row,review){
 if(!row?.criteria)return ''
 const verdict=(mask,i)=>mask==null?'未评':mask&(1<<i)?'通过':'未通过'
 return reportTable(['评估标准','权重','自动','独立评审'],row.criteria.map((name,i)=>[
  name,row.weights[i]+' 分',verdict(row.checks,i),verdict(review?.reviewerChecks,i)]))
}
function overviewBody(){
 const t=focusRun
 const prev=all.find(p=>p.device===t.device&&p.run===t.previousRun&&p.project===t.project)
 return `<div class="detail"><div class="line"><b>${esc(t.project)}</b>${badge(t.state,statsFor(t,t.stage))}</div>${observation(t)}<div class="facts">${[['Session',t.sessionId||'未采集'],['执行编号',t.run],['Langfuse Trace ID',t.traceId||'未采集'],['设备',t.device],['产品类型',t.product?t.product.toUpperCase()+' 端':'未采集'],['研发模式',modes[t.mode]],['本次执行 Token',t.tokens?.toLocaleString('zh-CN')??'未知'],['首次事件',stamp(t.started)],['最近事件',stamp(t.occurred)]].map(([k,v])=>`<div><small>${k}</small>${esc(v)}</div>`).join('')}</div></div>
 ${t.clockError?'<p class="missing">事件时间倒退，无法核实本次耗时。</p>':timeBreakdown()}
 ${t.sessionId?`<p><button class="link" onclick="sameSession()">查看同一需求的全部执行（${all.filter(r=>r.sessionId===t.sessionId).length}）</button></p>`:''}
 ${t.previousRun?`<p>上一轮 ${prev?`<button class="link" onclick="previous()">${esc(t.previousRun)}</button>`:esc(t.previousRun)}</p>`:''}
 ${t.missing?`<p class="missing">缺少 ${t.missing} 个序号，等待补报。</p>`:''}
 <div class="line spacer"><h3>阶段耗时</h3><small>各阶段最近一轮</small></div>${full.map((n,i)=>{
 const rows=events.filter(e=>e.kind==='stage'&&e.stage===i),s=stepStatus(t,i)==='stale'?'stale':rows.at(-1)?.state||stepStatus(t,i)
 const {ms,start,at}=attemptTiming(rows.filter(e=>e.attempt===rows.at(-1)?.attempt))
 const total=t.elapsedMs,left=at!=null&&total>0?Math.max(0,Math.min(99,(at-t.started)*100/total)):null
 return `<button class="stage inspect" onclick="phase(${i})"><em>${n}</em><div class="rail">${left!=null&&measured(ms)?`<i style="left:${left}%;width:${Math.min(100-left,Math.max(1,ms*100/total))}%;background:${s==='failed'?'#dc4656':'#02947f'}"></i>`:''}</div>${badge(s,rows.at(-1))}<span class="minor">${elapsed(ms,start)}</span>${I('right')}</button>`
 }).join('')}${runHistory()}<div class="foot">只读快照 · 请在 Codex 中处理确认和重试</div>`
}
function sameSession(){
 const session=focusRun.sessionId;selectedProject='';go(1,true);filters.query=session;render();refresh()
}
function previous(){
 const t=focusRun;viewDemand(all.find(p=>p.device===t.device&&p.run===t.previousRun&&p.project===t.project))
}
function versions(row,score){
 if(!row)return ''
 const values=[({langfuse:'Langfuse 在线',local:'本地备份',cache:'缓存快照'}[row.resourceSource]||(row.rubricVersion===0?'本地备份':'来源未记录')),row.rootVersion!=null&&'主技能 v'+row.rootVersion,row.product&&row.product.toUpperCase()+' 端',row.skillVersion!=null&&'技能 v'+row.skillVersion,
  row.promptVersion!=null&&'模板 v'+row.promptVersion,row.rubricVersion!=null&&'评估标准 '+(row.rubricVersion?'v'+row.rubricVersion:'本地备份'),
  score?.threshold!=null&&'达标线 '+score.threshold]
 return values.filter(Boolean).join(' · ')
}
function phase(i,n){
 const part=events.filter(e=>e.stage===i),attempts=Array.from(new Set(part.map(e=>e.attempt))).sort((a,b)=>a-b)
 n??=part.findLast(e=>e.kind==='stage')?.attempt??attempts.at(-1)
 const rows=part.filter(e=>e.attempt===n&&e.kind==='stage'),latest=rows.at(-1)
 const links=artifactsFor(i,n)
 const related=materials.filter(d=>d.project===focusRun.project&&d.stage===i&&!d.run&&!links.some(l=>l.url===d.url))
 const proofs=part.filter(e=>e.attempt===n&&e.kind==='evidence')
 const tokens=part.filter(e=>e.attempt===n&&e.tokens!=null).at(-1)?.tokens
 const item=quality([focusRun]).items.find(a=>a.stage===i&&a.attempt===n)
 const historical=stepStatus(focusRun,i)==='stale'||n<focusRun.stageStats?.[i]?.attempt
 const {review,score}=grades(rows),versionInfo=versions(latest,score)
 const {ms,start,wait}=attemptTiming(rows)
 show('阶段详情',`<div class="line spacer"><button class="link" onclick="document.getElementById('modal').close()">返回执行详情</button><small>${esc(focusRun.project)}</small></div>${observation(focusRun)}${phasebar('phase',i)}
 <div class="line"><h2>${full[i]}</h2>${badge(latest?.state||(n!=null?'unknown':stepStatus(focusRun,i)),latest)}</div>
 <div class="rounds spacer">${attempts.map(a=>`<button class="${a===n?'chosen':''}" aria-pressed="${a===n}" onclick="phase(${i},${a})">第 ${a} 轮</button>`).join('')}</div>
 ${historical?'<p class="missing">这是历史产物，当前需求版本需要重新确认。</p>':''}
 ${latest?.requirementVersion?'<p class="minor">需求 v'+latest.requirementVersion+'</p>':''}
 ${latest?.releaseVersion?'<p class="minor">私有发布 v'+latest.releaseVersion+'</p>':''}
 ${item?.decision?'<p class="minor">'+({accepted:'用户已接受',rejected:'用户已拒绝',authorized:'已授权私有发布'}[item.decision])+'</p>':''}
 ${item&&(item.points||item.changes.length)?scoreTable([item]):''}
 ${!latest?blank(stepStatus(focusRun,i)==='idle'?'本阶段尚未开始':'未采集到本阶段的执行记录'): `<div class="detail"><div class="line"><b>${reason(latest)}</b><span>本轮耗时 ${elapsed(ms,start)}</span></div>${wait!=null?`<small>已等待 ${elapsed(null,wait)}</small>`:''}${latest.revision?'<small>代码版本 '+esc(latest.revision)+'</small>':''}</div>`}
 ${proofs.length?'<h3 class="spacer">历史资料</h3>'+proofs.map(e=>'<div class="log"><time>'+stamp(e.committed)+'</time>项目提交 '+esc(e.revision.slice(0,10))+'</div>').join('')+'<p class="minor">时间来自项目提交，不能据此确认本轮执行结果或耗时。</p>':''}
 ${score||tokens!=null?'<div class="facts"><div><small>阶段质量</small>'+(score?score.quality+' / 100':'未评估')+'</div><div><small>截至此时的累计 Token</small>'+(tokens??'未知')+'</div></div>':''}
 ${review?`<p class="minor">独立评审 · ${review.reviewerPassed?'已通过':'需要修改'} · ${review.reviewerScore} / 100</p>`:''}
 ${ruleTable(score,review)}
 ${i===7?'<p>'+esc(releaseNote(item))+'</p>':''}
 ${checkResults('自动检查',score?.checks,score?.weights)}${checkResults('独立评审',review?.reviewerChecks,score?.weights)}
 ${versionInfo?`<p class="minor">${esc(versionInfo)}</p>`:''}
 <h3 class="spacer">阶段产物</h3>${links.map(material).join('')||'<p class="minor">暂无关联产物</p>'}
 ${related.length?'<h3 class="spacer">项目参考资料</h3>'+related.map(material).join(''):''}
 <h3 class="spacer">执行事件</h3>${rows.map(e=>`<div class="log"><time>${stamp(e.occurred)}</time>${reason(e)}${e.reviewerScore!=null?' · 独立评审 '+e.reviewerScore:''}</div>`).join('')}`)
}
tab=params().get('view')==='records'?1:params().get('view')==='knowledge'?2:0
if(history.state?.filters)Object.assign(filters,history.state.filters)
render();refresh()
setInterval(tick,1000)
setInterval(()=>{if(!document.hidden&&!$('modal').open&&!['INPUT','SELECT'].includes(document.activeElement.tagName))refresh()},5000)
