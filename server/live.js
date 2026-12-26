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
 return links?'<div class="trace-links">'+links+'</div>':''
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
function demandList(){
 const groups=new Map(),counts=new Map()
 for(const row of all){
  const key=demandKey(row)
  counts.set(key,(counts.get(key)||0)+1)
 }
 current.forEach((t,i)=>{
  const key=demandKey(t)
  if(!groups.has(key))groups.set(key,{t,i})
 })
 return `<section class="box demand-list spacer"><div class="line panelhead"><div class="flex"><h2>需求列表</h2><span class="count">${groups.size}</span></div><small>${current.length} 次执行 · 按最近活动排序</small></div>
 <div class="demand-grid demand-labels"><span>需求 / 设备</span><span>项目</span><span>最近状态</span><span>阶段进度</span><span>本次耗时</span><span>最近活动</span></div>
 ${[...groups.values()].map(({t,i})=>{
 const count=counts.get(demandKey(t))
 return `<a class="demand-grid demand-entry" href="${esc(detailURL(t))}" onclick="chooseDemand(event,${i})">
 <div class="demand-name"><span class="square" ${paint(pal[t.state])}>${I('terminal',19)}</span><span><b title="${esc(heading(t))}">${esc(heading(t))}</b><small>${esc(t.device)} · ${count} 次执行</small></span></div>
 <span class="demand-project">${esc(t.project)}</span>
 <div>${badge(t.state,statsFor(t,t.stage))}</div>
 <div class="demand-progress"><span>${full[t.stage]} ${t.missing?' · 缺少事件':''}</span><div>${full.map((name,j)=>`<i title="${name} · ${labels[stepStatus(t,j)]}" ${paint(pal[stepStatus(t,j)]??5)}></i>`).join('')}</div></div>
 <div class="demand-elapsed"><small>耗时 </small>${elapsed(t.elapsedMs,clockStart(t))}</div>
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
 const others=all.filter(d=>sameDemand(t,d))
 const {signoff}=quality([t])
 const title=esc(heading(t))
 const multiProject=others.some(r=>r.project!==t.project),multiDevice=others.some(r=>r.device!==t.device)
 const context=r=>[multiProject&&r.project,multiDevice&&r.device].filter(Boolean).map(esc).join(' / ')
 const selector=others.length>1?`<select class="ctrl run-select" aria-label="切换执行" onchange="selectExecution(this.value)">${others.map((r,i)=>`<option value="${all.indexOf(r)}" ${r===t?'selected':''}>${context(r)?context(r)+' · ':''}第 ${others.length-i} 次执行 · ${stamp(r.started??r.occurred)}</option>`).join('')}</select>`:''
 document.title=heading(t)+' · BuildFlow'
 $('app').innerHTML=`<div class="line breadcrumb">${back}<small>${esc(t.project)} / 需求详情</small>${selector}</div>
 <div class="demand-title"><h1 title="${title}">${title}</h1></div>
 <div class="run-summary">
 ${badge(t.state,statsFor(t,t.stage))}
 ${!['completed','done'].includes(t.state)?`<b>${full[t.stage]}</b>`:''}
 ${measured(t.elapsedMs)?`<span>本次耗时 <b>${elapsed(t.elapsedMs,clockStart(t))}</b></span>`:''}
 ${signoff?`<span>本人签收 <b>${esc(signed(signoff))}</b></span>`:''}
 ${observation(t)}</div>
 ${failed?'<p role="alert">同步异常，显示上次读取的记录。</p>':''}
 ${t.missing||t.clockError?'<p class="missing">事件缺失或时间异常，部分阶段耗时不可用。</p>':''}
 <div id="runGraph" hidden></div><div id="runNotice" role="status"></div>`
 window.buildFlowGraph($('runGraph'),[{inline:true,key:t.project+'/'+t.device+'/'+t.run,
  stage:n=>{if(focusRun===t)phase(n);else loadDemand(t,n)},
  stages:full.map((name,n)=>stageCard(t,name,n))}])
 if(initialStage!=null)loadDemand(t,initialStage)
}
async function loadDemand(t,stage){
 const serial=++detailRequest
 $('runNotice').textContent='正在读取阶段资料…'
 try{
  const data=await pages('/v1/runs/'+t.device+'/'+t.run,'events',t.project)
  if(serial!==detailRequest||!atDetail())return
  focusRun=t;events=data.filter(e=>e.payload.kind!=='trace').map(({payload,...e})=>({...e,...payload}))
  $('runNotice').textContent=''
  phase(stage)
 }catch{
  if(serial===detailRequest&&$('runNotice'))$('runNotice').innerHTML='无法读取阶段资料。<button class="link" onclick="render('+stage+')">重试</button>'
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
 return `<a class="artifact" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer"><span class="square" ${paint(0)}>${I('book')}</span><div><b>${text}</b><small>${d.version?'v'+d.version+' · ':''}已核验</small></div><span class="link">打开飞书 ${I('right',14)}</span></a>`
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
 if(status==='stale')return {...card,attempt:data.attempt}
 const {ms,start}=stageTiming(t,{...data,state:status,stage:i})
 const docs=materials.filter(d=>d.project===t.project&&d.run===t.run&&d.device===t.device&&d.stage===i&&d.attempt===data.attempt&&d.sync==='verified'&&verified(d)).length
 return {...card,docs,attempt:data.attempt,elapsed:measured(ms)?clockValue(ms,start):null,clockStart:start}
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
 show(full[i],`<div class="node-info">
 ${attempts.length>1?`<div class="rounds">${attempts.map(a=>`<button class="${a===n?'chosen':''}" aria-pressed="${a===n}" onclick="phase(${i},${a})">第 ${a} 轮</button>`).join('')}</div>`:''}
 ${status==='stale'?'<p class="missing">需求已修订，本阶段需要重新确认。</p>':''}
 ${!latest?`<p class="minor">${status==='idle'?'本阶段尚未开始':'未采集到本阶段的执行记录'}</p>`:
 `<div class="phase-state"><b ${paint(pal[latest.state]??5)}>${esc(reason(latest))}</b>
 ${measured(ms)?`<span>本轮耗时 ${elapsed(ms,start)}</span>`:''}${wait!=null?`<span>已等待 ${elapsed(null,wait)}</span>`:''}</div>`}
 ${originNote(rows)}
 ${result?`<p>${esc(result)}</p>`:''}
 ${links.length?`<section><h3>阶段产物</h3>${links.map(material).join('')}</section>`:''}
 ${i===6&&latestAttempt&&q.cases.length?`<p class="test-result">本次执行 · 用例通过 ${q.passed}/${q.cases.length}${q.recovered?' · 复测恢复 '+q.recovered+' 项':''}</p>`:''}
 ${assessment(latest&&stats?.attempt===n?{...stats,...latest}:latest,score,review,item)}
 ${proofs.length?`<p class="minor">历史资料 · ${stamp(proofs.at(-1).committed)}，不能据此确认本轮执行结果或耗时。</p>`:''}
 ${related.length?'<section><h3>项目参考资料</h3>'+related.map(material).join('')+'</section>':''}
 </div>`)
}
tab=params().get('view')==='records'?1:params().get('view')==='knowledge'?2:0
if(history.state?.filters)Object.assign(filters,history.state.filters)
render();refresh()
setInterval(tick,1000)
setInterval(()=>{if(!document.hidden&&!$('modal').open&&!['INPUT','SELECT'].includes(document.activeElement.tagName))refresh()},5000)
