const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const stamp=n=>n?new Date(n).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'未知'
const duration=ms=>ms==null?'—':Math.max(0,Math.floor(ms/3600000))+':'+[Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>('0'+n).slice(-2)).join(':')
const labels={running:'执行中',waiting:'待确认',done:'阶段完成',failed:'异常',skipped:'已跳过',completed:'已完成',unknown:'未采集',evidence:'有历史资料',idle:'未开始'}
const pal={running:0,waiting:1,done:2,failed:3,skipped:4,completed:2,unknown:5,evidence:0,idle:5}
const reasons={approval:'等待授权',requirements:'需求待确认',prototype:'原型待确认',test:'测试未通过',build:'构建异常',timeout:'执行超时',deployment:'部署异常',interrupted:'执行中断',review:'等待复核',dependency:'依赖不可用'}
const modes={quick:'快速',standard:'标准',professional:'专业'}
const docs={prd:'需求文档',prototype:'交互原型',design:'技术方案',report:'阶段报告',review:'评审记录',release:'发布记录',test:'测试报告',notes:'项目记录',spec:'产品规格',code:'编码记录'}
const badge=s=>`<span class="pill" ${paint(pal[s]??5)}><i class="dot"></i>${labels[s]||labels.unknown}</span>`
const blank=t=>`<div class="empty">${t}</div>`
const filters={sessionId:'',device:'',state:'',range:'',query:''}
let selectedProject=new URL(location.href).searchParams.get('project')||'',projects=[],knowledge=[],knowledgeQuery='',lineOfBusiness=''
const scoped=url=>url+(url.includes('?')?'&':'?')+'project='+encodeURIComponent(selectedProject)
let all=[],materials=[],tab=0,loaded=false,failed=false,busy=false,lastUpdate=0,current=[],detailRequest=0
const get=async url=>{let r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(r.status);return r.json()}
async function pages(url,key){
 url=scoped(url)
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
function go(i,clear=false){tab=i;if(clear)for(const k in filters)filters[k]='';render()}
function filterBy(k,v){filters[k]=filters[k]===v?'':v;go(1)}
async function withTrace(t){
 if(!t.sessionId||!crypto.subtle)return t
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
  const s=stepStatus(t,i)
  const line=['done','completed'].includes(s)?'--next:#74cdb9;':''
  const prev=['done','completed'].includes(t.steps[i-1])?'--track:#74cdb9;':''
  return `<button class="step" style="${line+prev}" aria-label="${full[i]} · ${labels[s]}" title="${full[i]} · ${labels[s]}" onclick="openRun(${j},${i})"><span class="node ${['idle','unknown'].includes(s)?'wait':i===t.stage?'current':''}" ${paint(pal[s])}>${['idle','unknown'].includes(s)?'':s==='evidence'?I('book',14):s==='skipped'?'–':I(['dots','pause','check','alert'][pal[s]],14,3)}</span><label>${i===4?'用例':name}</label></button>`
 }).join('')}</div>`
}
function runTable(){
 return `<section id="runTable" class="box spacer"><div class="line panelhead"><div class="flex"><h2>${tab?'执行记录':'任务进度'}</h2><span class="count">${current.length}</span></div><small>点击节点查看阶段详情</small></div>
 <div class="scroll"><div class="grid thead"><span>需求 / 执行编号</span><span>当前状态</span><div class="steps">${steps.map(n=>`<span>${n}</span>`).join('')}</div><span class="time">时间跨度</span></div>
 ${current.map((t,j)=>`<div class="grid row"><button class="project openTrace" onclick="openRun(${j})"><span class="tile square" ${paint(pal[t.state])}>${I('terminal',19)}</span><div><b>${esc(t.sessionId?'需求 '+t.sessionId.slice(3,11):t.project)}</b><small title="${esc(t.run)}">${esc(t.device)} · ${esc(t.run.slice(0,9))}</small>${tab?`<small>${stamp(t.occurred)}</small>`:''}</div></button>
 <div>${badge(t.state)}${t.missing?`<small class="missing">缺 ${t.missing} 条</small>`:''}</div>${pipeline(t,j)}<span class="time">${duration(t.started===t.occurred||t.missing?null:t.occurred-t.started)}</span><button class="end" aria-label="执行详情" onclick="openRun(${j})">${I('right')}</button></div>`).join('')||blank(all.length?'没有符合筛选条件的执行。':'尚未收到 BuildFlow 技能上报的执行记录。')}</div></section>`
}
function material(d){
 const text=esc(d.title||(d.project+' · '+(docs[d.doc]||'文档')))
 if(!/^https:\/\/[a-z0-9-]+\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(d.url||'')||d.sync&&d.sync!=='verified')
 return `<div class="artifact">${text} · ${d.sync==='failed'?'同步失败':'待核验'}</div>`
 return `<a class="artifact" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer"><span class="square" ${paint(0)}>${I('book')}</span><div><b>${text}</b><small>${full[d.stage]} · ${d.run?esc(d.run.slice(0,8))+' · ':''}${d.version?'v'+d.version+' · ':''}已核验</small></div><span class="link">打开飞书 ${I('right',14)}</span></a>`
}
function knowledgeRows(){
 const results=knowledge.map((k,i)=>({...k,i})).filter(k=>(!lineOfBusiness||lineOfBusiness===k.product)&&k.summary.toLowerCase().includes(knowledgeQuery.toLowerCase().trim()))
 return results.map(k=>`<article class="kb-row"><div class="line"><b>${esc(k.product.toUpperCase())} 端 · 交付复盘</b><small>${stamp(k.occurred)}</small></div>
 <p>${esc(k.summary)}</p><div class="line"><button class="link" onclick="sourceRun(${k.i})">来源需求 · ${esc(k.run.slice(0,9))}</button>
 <a class="link" referrerpolicy="no-referrer" rel="noopener noreferrer" href="${esc(k.url)}" target="_blank">飞书原文 ↗</a></div></article>`).join('')||blank(knowledge.length?'没有匹配的项目知识':'本项目暂无已归档的知识条目。完成交付复盘并启用知识同步后，条目会显示在这里。')
}
function library(){
 return `<section class="box kb"><div class="kb-toolbar"><label class="ctrl search">${I('search')}<input aria-label="搜索项目知识" placeholder="搜索项目知识" value="${esc(knowledgeQuery)}" oninput="knowledgeQuery=this.value;$('entries').innerHTML=knowledgeRows()"></label>
 <select class="ctrl" aria-label="知识产品类型" onchange="lineOfBusiness=this.value;$('entries').innerHTML=knowledgeRows()">${[['','所有产品类型'],['b','B 端'],['c','C 端']].map(([v,n])=>`<option value="${v}" ${lineOfBusiness===v?'selected':''}>${n}</option>`).join('')}</select></div><div id="entries">${knowledgeRows()}</div></section>`
}
function sourceRun(i){
 const k=knowledge[i],t=all.find(t=>t.run===k.run&&t.device===k.device)
 if(t)openRun(-1,8,t)
}
function cards(){
 const tl=current.filter(t=>t.tokens!=null)
 return `<div class="stats">${['running','waiting','failed','completed','tokens'].map((s,i)=>{
 const value=s==='tokens'?(tl.length?tl.reduce((a,t)=>a+t.tokens,0).toLocaleString():'—'):current.filter(t=>t.state===s).length
 const tag=s==='tokens'?'div':'button'
 return `<${tag} class="box metric" ${paint(pal[s]??4)} ${s==='tokens'?'':`onclick="filterBy('state','${s}')"`}><div class="flex"><span class="square">${I(['pulse','clock','alert','done','token'][i])}</span>${labels[s]||'Token 消耗'}</div><div class="num">${value}</div>${s==='tokens'&&tl.length<current.length?`<small>${current.length-tl.length} 轮未上报</small>`:''}</${tag}>`
 }).join('')}</div>`
}
function render(){
 topBar()
 const midnight=new Date();midnight.setHours(0,0,0,0)
 const lower=filters.range==='today'?+midnight:filters.range==='week'?+midnight-6*86400000:0
 current=all.filter(t=>t.occurred>=lower&&['sessionId','state','device'].every(k=>!filters[k]||t[k]===filters[k])&&[t.project,t.run,t.traceId,t.device,t.previousRun,t.sessionId].join(' ').toLowerCase().includes(filters.query.toLowerCase().trim()))
 const opts=k=>Array.from(new Set(all.map(t=>t[k]))).map(v=>[v,v])
 const toolbar=`<div class="tools tabletools">${option('sessionId','全部需求',opts('sessionId').filter(([s])=>s).map(([s])=>[s,'需求 '+s.slice(3,11)]))}${option('device','全部设备',opts('device'))}${option('state','全部状态',Object.entries(labels).slice(0,6))}${option('range','全部时间',[['today','今天'],['week','近 7 天']])}
 <label class="ctrl search">${I('search')}<input id="query" type="search" placeholder="项目、设备、Trace、Session" value="${esc(filters.query)}" oninput="search(this)"></label><button class="link" onclick="go(tab,true)">重置</button></div>`
 $('app').innerHTML=`<div class="line titlebar"><div class="flex"><h1>${['Codex 执行概览','执行记录','项目知识库'][tab]}</h1>${projects.length?`<select aria-label="切换项目" class="ctrl scope" onchange="location.assign('/?project='+encodeURIComponent(this.value))">${projects.map(v=>`<option ${v===selectedProject?'selected':''}>${esc(v)}</option>`).join('')}</select>`:''}</div><button class="ctrl" onclick="refresh()">${I('pulse')}${lastUpdate?'更新于 '+stamp(lastUpdate):'刷新'}</button></div>
 ${failed?'<p role="alert" class="hint" style="--color:#b67707;--tint:#fff3df">暂时无法读取执行状态。仅保留上次成功同步的数据。</p>':''}
 ${!loaded?blank(failed?'请稍后重试':'正在读取个人工作区…'):tab===2?library():toolbar+(tab?'':cards())+runTable()}
 <div class="foot">BuildFlow · 仅记录明确启用的技能任务 · 每 5 秒刷新</div>`
 window.buildFlowGraph(tab===0?$('runTable'):null,current.map((t,i)=>({
  key:t.device+'/'+t.run,name:t.sessionId?'需求 '+t.sessionId.slice(3,11):t.project,trace:t.device+' · '+t.run.slice(0,9),status:t.state,
  index:t.stage,time:stamp(t.occurred),tokens:t.tokens?.toLocaleString()??'未知',elapsed:duration(t.started===t.occurred||t.missing?null:t.occurred-t.started),
  stage:n=>openRun(i,n),detail:()=>openRun(i),
  stages:full.map((name,n)=>({name,compact:['初始','需求','原型','设计','用例','编码','验证','发布','归档'][n],status:stepStatus(t,n),
   docs:materials.filter(d=>d.project===t.project&&d.stage===n&&(!d.run||d.run===t.run&&d.device===t.device)).length}))
 })))
}
function search(input){
 const start=input.selectionStart
 filters.query=input.value;render();$('query').focus();$('query').setSelectionRange(start,start)
}
async function refresh(){
 if(busy)return
 busy=true
 try{
 const names=(await get('/v1/projects')).projects
 if(!selectedProject)selectedProject=names[0]||''
 if(!names.includes(selectedProject)){
   projects=names;all=[];knowledge=[];materials=[];loaded=true;failed=!!selectedProject;render();return
 }
 const [runs,m,k]=await Promise.all([pages('/v1/runs','runs'),get(scoped('/v1/materials')),pages('/v1/knowledge','entries')])
 const unchanged=loaded&&!failed&&JSON.stringify([runs,m,k,names])===JSON.stringify([all.map(({traceId,...t})=>t),materials,knowledge,projects])
 lastUpdate=Date.now()
 if(unchanged){document.querySelector('.titlebar button').innerHTML=I('pulse')+'更新于 '+stamp(lastUpdate);return}
 all=await Promise.all(runs.map(withTrace));materials=m;knowledge=k;projects=names;loaded=true;failed=false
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
async function openRun(index,stage,t=current[index]){
 const serial=++detailRequest
 show('执行详情',blank('正在读取阶段事件…'))
 try{
 const data=await pages('/v1/runs/'+t.device+'/'+t.run,'events')
 if(serial!==detailRequest||!$('modal').open)return
 focusRun=t;events=data.map(({payload,...e})=>({...e,...payload}))
 if(stage===undefined)overview();else phase(stage)
 }catch{if(serial===detailRequest&&$('modal').open)show('执行详情',blank('无法读取此记录，请稍后重试。'))}
}
function overview(){
 const t=focusRun
 const prev=all.find(p=>p.device===t.device&&p.run===t.previousRun&&p.project===t.project)
 show('执行详情',`<div class="detail"><div class="line"><b>${esc(t.project)}</b>${badge(t.state)}</div><div class="facts">${[['Session',t.sessionId||'未采集'],['执行编号',t.run],['Langfuse Trace ID',t.traceId||'未采集'],['设备',t.device],['产品类型',t.product?t.product.toUpperCase()+' 端':'未采集'],['研发模式',modes[t.mode]],['累计 Token',t.tokens??'未知'],['首次事件',stamp(t.started)],['最近事件',stamp(t.occurred)]].map(([k,v])=>`<div><small>${k}</small>${esc(v)}</div>`).join('')}</div></div>
 ${t.sessionId?`<p><button class="link" onclick="sameSession()">查看同一需求的全部执行（${all.filter(r=>r.sessionId===t.sessionId).length}）</button></p>`:''}
 ${t.previousRun?`<p>上一轮 ${prev?`<button class="link" onclick="previous()">${esc(t.previousRun)}</button>`:esc(t.previousRun)}</p>`:''}
 ${t.missing?`<p class="missing">缺少 ${t.missing} 个序号，等待补报。</p>`:''}
 <h3 class="spacer">阶段耗时</h3>${full.map((n,i)=>{
 const rows=events.filter(e=>e.kind==='stage'&&e.stage===i),s=rows.at(-1)?.state||stepStatus(t,i)
 const end=rows.at(-1),start=rows.find(e=>e.attempt===end?.attempt&&e.state==='running')
 const elapsed=end?.elapsedMs??(start&&['failed','done','completed'].includes(s)?Math.max(0,end.occurred-start.occurred):null)
 const total=Math.max(1,t.occurred-t.started),left=Math.max(0,Math.min(99,(start?.occurred-t.started)*100/total))
 return `<button class="stage inspect" onclick="phase(${i})"><em>${n}</em><div class="rail">${start&&elapsed!=null?`<i style="left:${left}%;width:${Math.min(100-left,Math.max(1,elapsed*100/total))}%;background:${s==='failed'?'#dc4656':'#02947f'}"></i>`:''}</div>${badge(s)}<span class="minor">${duration(elapsed)}</span>${I('right')}</button>`
 }).join('')}<div class="foot">只读快照 · 请在 Codex 中处理确认和重试</div>`)
}
function sameSession(){
 $('modal').close();go(1,true);filters.query=focusRun.sessionId;render()
}
function previous(){
 const t=focusRun;go(1,true)
 openRun(current.findIndex(p=>p.device===t.device&&p.run===t.previousRun&&p.project===t.project))
}
function phase(i,n){
 const part=events.filter(e=>e.stage===i),attempts=Array.from(new Set(part.map(e=>e.attempt))).sort((a,b)=>a-b)
 n??=attempts.at(-1)
 const rows=part.filter(e=>e.attempt===n&&e.kind==='stage'),latest=rows.at(-1)
 const links=new Map()
 part.filter(e=>e.attempt===n&&e.kind==='artifact').forEach(d=>links.set(d.doc+':'+d.version,d))
 const related=materials.filter(d=>d.project===focusRun.project&&d.stage===i&&!d.run&&![...links.values()].some(l=>l.url===d.url))
 const proofs=part.filter(e=>e.kind==='evidence')
 const tokens=part.filter(e=>e.attempt===n&&e.tokens!=null).at(-1)?.tokens
 const review=rows.filter(e=>e.reviewerScore!=null).at(-1)
 const score=rows.filter(e=>e.quality!=null).at(-1)
 const elapsed=latest?.elapsedMs??(rows[0]?.state==='running'&&['done','completed','failed'].includes(latest.state)?latest.occurred-rows[0].occurred:null)
 show('阶段详情',`<div class="line spacer"><button class="link" onclick="overview()">返回执行详情</button><small>${esc(focusRun.project)}</small></div>${phasebar('phase',i)}
 <div class="line"><h2>${full[i]}</h2>${badge(latest?.state||stepStatus(focusRun,i))}</div>
 <div class="rounds spacer">${attempts.map(a=>`<button class="${a===n?'chosen':''}" onclick="phase(${i},${a})">第 ${a} 轮</button>`).join('')}</div>
 ${!latest?blank(stepStatus(focusRun,i)==='idle'?'本阶段尚未开始':'未采集到本阶段的执行记录'): `<div class="detail"><div class="line"><b>${reasons[latest.reasonCode]||labels[latest.state]}</b><span>${elapsed===null?'耗时未知':duration(elapsed)}</span></div>${latest.revision?'<small>代码版本 '+esc(latest.revision)+'</small>':''}</div>`}
 ${proofs.length?'<h3 class="spacer">历史资料</h3>'+proofs.map(e=>'<div class="log"><time>'+stamp(e.committed)+'</time>项目提交 '+esc(e.revision.slice(0,10))+'</div>').join('')+'<p class="minor">时间来自项目提交，不能据此确认本轮执行结果或耗时。</p>':''}
 ${score||tokens!=null?'<div class="facts"><div><small>阶段质量</small>'+(score?score.quality+' / 100':'未评估')+'</div><div><small>截至此时的累计 Token</small>'+(tokens??'未知')+'</div></div>':''}
 ${review?`<p class="minor">独立评审 · ${review.reviewerPassed?'已通过':'需要修改'} · ${review.reviewerScore} / 100</p>`:''}
 ${latest?.rubricVersion!=null?`<p class="minor">${latest.product==='b'?'B':'C'} 端 · 技能 v${latest.skillVersion} · 模板 v${latest.promptVersion} · 评估标准 ${latest.rubricVersion?'v'+latest.rubricVersion:'本地备份'}${score?.threshold?' · 达标线 '+score.threshold:''}</p>`:''}
 <h3 class="spacer">阶段产物</h3>${[...links.values()].map(material).join('')||'<p class="minor">暂无关联产物</p>'}
 ${related.length?'<h3 class="spacer">项目参考资料</h3>'+related.map(material).join(''):''}
 <h3 class="spacer">执行事件</h3>${rows.map(e=>`<div class="log"><time>${stamp(e.occurred)}</time>${labels[e.state]} ${reasons[e.reasonCode]||''}</div>`).join('')}`)
}
render();refresh()
setInterval(()=>{if(!document.hidden&&!$('modal').open&&!['INPUT','SELECT'].includes(document.activeElement.tagName))refresh()},5000)
