const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const stamp=n=>n?new Date(n).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'未知'
const duration=ms=>ms==null?'—':Math.max(0,Math.floor(ms/3600000))+':'+[Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>('0'+n).slice(-2)).join(':')
const labels={running:'执行中',waiting:'待确认',done:'阶段完成',failed:'异常',skipped:'已跳过',completed:'已完成',unknown:'未采集'}
const pal={running:0,waiting:1,done:2,failed:3,skipped:4,completed:2,unknown:5}
const reasons={approval:'等待授权',requirements:'需求待确认',prototype:'原型待确认',test:'测试未通过',build:'构建异常',timeout:'执行超时',deployment:'部署异常',interrupted:'执行中断',review:'等待复核',dependency:'依赖不可用'}
const modes={quick:'快速',standard:'标准',professional:'专业'}
const docs={prd:'需求文档',prototype:'交互原型',design:'技术方案',report:'阶段报告',review:'评审记录',release:'发布记录',test:'测试报告',notes:'项目记录',spec:'产品规格',code:'编码记录'}
const badge=s=>`<span class="pill" ${paint(pal[s]??5)}><i class="dot"></i>${labels[s]||labels.unknown}</span>`
const blank=t=>`<div class="empty">${t}</div>`
const filters={project:'',device:'',state:'',range:'',query:''}
let all=[],devices=[],materials=[],tab=0,loaded=false,failed=false,busy=false,lastUpdate=0,current=[],detailRequest=0
const get=async url=>{let r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(r.status);return r.json()}
async function pages(url,key){
 const out=[]
 for(let cursor=0;cursor!=null;){
  const r=await get(url+'?limit=200&cursor='+cursor);out.push(...r[key]);cursor=r.next
 }
 return out
}
function topBar(){
 $('bar').innerHTML=`<div class="flex"><button class="logo" onclick="go(0,true)"><!--BRAND--></button><nav>${['执行概览','执行记录','客户端','阶段资料'].map((s,i)=>`<button class="navbtn ${tab===i?'active':''}" onclick="go(${i})">${I(['grid','list','monitor','book'][i])}${s}</button>`).join('')}</nav></div><div class="flex"><a class="demo" href="/demo">交互原型</a><span class="avatar">${I('monitor')}</span></div>`
}
const option=(k,label,opts)=>`<select class="ctrl" aria-label="${label}" onchange="filters.${k}=this.value;render()"><option value="">${label}</option>${opts.map(([v,t])=>`<option value="${esc(v)}" ${filters[k]===v?'selected':''}>${esc(t)}</option>`).join('')}</select>`
function go(i,clear=false){tab=i;if(clear)for(const k in filters)filters[k]='';render()}
function filterBy(k,v){filters[k]=filters[k]===v?'':v;go(1)}
function pipeline(t,j){
 return `<div class="steps">${steps.map((name,i)=>{
  const s=t.steps[i]||'unknown'
  const line=['done','completed'].includes(s)?'--next:#74cdb9;':''
  const prev=['done','completed'].includes(t.steps[i-1])?'--track:#74cdb9;':''
  return `<button class="step" style="${line+prev}" aria-label="${full[i]} · ${labels[s]}" title="${full[i]} · ${labels[s]}" onclick="openRun(${j},${i})"><span class="node ${s==='unknown'?'wait':i===t.stage?'current':''}" ${paint(pal[s])}>${s==='unknown'?'':s==='skipped'?'–':I(['dots','pause','check','alert'][pal[s]],14,3)}</span><label>${i===4?'用例':name}</label></button>`
 }).join('')}</div>`
}
function runTable(){
 return `<section id="runTable" class="box spacer"><div class="line panelhead"><div class="flex"><h2>${tab?'执行记录':'任务进度'}</h2><span class="count">${current.length}</span></div><small>点击节点查看阶段详情</small></div>
 <div class="scroll"><div class="grid thead"><span>项目 / Trace</span><span>当前状态</span><div class="steps">${steps.map(n=>`<span>${n}</span>`).join('')}</div><span class="time">时间跨度</span></div>
 ${current.map((t,j)=>`<div class="grid row"><button class="project openTrace" onclick="openRun(${j})"><span class="tile square" ${paint(pal[t.state])}>${I('terminal',19)}</span><div><b>${esc(t.project)}</b><small title="${esc(t.run)}">${esc(t.device)} · ${esc(t.run.slice(0,9))}</small>${tab?`<small>${stamp(t.occurred)}</small>`:''}</div></button>
 <div>${badge(t.state)}${t.missing?`<small class="missing">缺 ${t.missing} 条</small>`:''}</div>${pipeline(t,j)}<span class="time">${duration(t.started===t.occurred||t.missing?null:t.occurred-t.started)}</span><button class="end" aria-label="执行详情" onclick="openRun(${j})">${I('right')}</button></div>`).join('')||blank(all.length?'没有符合筛选条件的执行。':'尚未收到 BuildFlow 技能上报的执行记录。')}</div></section>`
}
function material(d){
 const text=esc(d.title||(d.project+' · '+(docs[d.doc]||'文档')))
 if(!/^https:\/\/[a-z0-9-]+\.feishu\.cn\/docx\/[a-zA-Z0-9]{16,50}$/.test(d.url||'')||d.sync&&d.sync!=='verified')
 return `<div class="artifact">${text} · ${d.sync==='failed'?'同步失败':'待核验'}</div>`
 return `<a class="artifact" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer"><span class="square" ${paint(0)}>${I('book')}</span><div><b>${text}</b><small>${full[d.stage]} · ${d.run?esc(d.run.slice(0,8))+' · ':''}${d.version?'v'+d.version+' · ':''}已核验</small></div><span class="link">打开飞书 ${I('right',14)}</span></a>`
}
function library(){
 return `<section class="box library"><div class="line"><h2>BuildFlow · 阶段资料</h2><span class="count">${materials.length} 份已核验</span></div>
 <div class="localsteps">${full.map((name,i)=>`<button class="${materials.some(d=>d.stage===i)?'hasdoc':''}" onclick="openDoc(${i})">${I(materials.some(d=>d.stage===i)?'book':'dots',16)}${name}</button>`).join('')}</div>
 ${tab===3?materials.map(material).join('')||blank('尚未归档文档'):''}</section>`
}
function cards(){
 const tl=current.filter(t=>t.tokens!=null)
 return `<div class="stats">${['running','waiting','failed','completed','tokens'].map((s,i)=>{
 const value=s==='tokens'?(tl.length?tl.reduce((a,t)=>a+t.tokens,0).toLocaleString():'—'):current.filter(t=>t.state===s).length
 const tag=s==='tokens'?'div':'button'
 return `<${tag} class="box metric" ${paint(pal[s]??4)} ${s==='tokens'?'':`onclick="filterBy('state','${s}')"`}><div class="flex"><span class="square">${I(['pulse','clock','alert','done','token'][i])}</span>${labels[s]||'Token 消耗'}</div><div class="num">${value}</div>${s==='tokens'&&tl.length<current.length?`<small>${current.length-tl.length} 轮未上报</small>`:''}</${tag}>`
 }).join('')}</div>`
}
function deviceList(){
 return `<section class="box spacer"><div class="line panelhead"><h2>客户端</h2><small>90 秒内收到有效心跳视为在线</small></div>${devices.map((d,i)=>`<button class="machine" onclick="go(1,true);filterBy('device',devices[${i}].device)"><span class="square tile">${I('laptop',21)}</span><div><b>${esc(d.device)}</b><small>最近心跳 ${stamp(d.heartbeat)} · 最近上报 ${stamp(d.received)}</small></div><span class="end pill" ${paint(d.online?2:5)}>${d.online?'在线':'离线'}</span>${I('right')}</button>`).join('')||blank('暂无设备记录')}</section>`
}
function render(){
 topBar()
 const midnight=new Date();midnight.setHours(0,0,0,0)
 const lower=filters.range==='today'?+midnight:filters.range==='week'?+midnight-6*86400000:0
 current=all.filter(t=>t.occurred>=lower&&['project','state','device'].every(k=>!filters[k]||t[k]===filters[k])&&[t.project,t.run,t.device,t.previousRun].join(' ').toLowerCase().includes(filters.query.toLowerCase().trim()))
 const opts=k=>Array.from(new Set(all.map(t=>t[k]))).map(v=>[v,v])
 const toolbar=`<div class="tools tabletools">${option('project','全部项目',opts('project'))}${option('device','全部设备',opts('device'))}${option('state','全部状态',Object.entries(labels).slice(0,-1))}${option('range','全部时间',[['today','今天'],['week','近 7 天']])}
 <label class="ctrl search">${I('search')}<input id="query" type="search" placeholder="搜索项目、设备、Trace" value="${esc(filters.query)}" oninput="search(this)"></label><button class="link" onclick="go(tab,true)">重置</button></div>`
 $('app').innerHTML=`<div class="line titlebar"><h1>${['Codex 执行概览','执行记录','客户端','阶段资料'][tab]}</h1><button class="ctrl" onclick="refresh()">${I('pulse')}${lastUpdate?'更新于 '+stamp(lastUpdate):'刷新'}</button></div>
 ${failed?'<p role="alert" class="hint" style="--color:#b67707;--tint:#fff3df">暂时无法读取执行状态。仅保留上次成功同步的数据。</p>':''}
 ${!loaded?blank(failed?'请稍后重试':'正在读取个人工作区…'):tab===3?library():tab===2?deviceList():toolbar+(tab?'':cards())+runTable()+(tab?'':library()+deviceList())}
 <div class="foot">BuildFlow · 仅记录明确启用的技能任务 · 每 5 秒刷新</div>`
 window.buildFlowGraph(tab===0?$('runTable'):null,current.map((t,i)=>({
  key:t.device+'/'+t.run,name:t.project,trace:t.device+' · '+t.run.slice(0,9),status:t.state,
  stage:n=>openRun(i,n),detail:()=>openRun(i),
  stages:full.map((name,n)=>({name,compact:['初始','需求','原型','设计','用例','编码','验证','发布','归档'][n],status:t.steps[n]||'unknown',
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
 const [runs,ds,m]=await Promise.all([pages('/v1/runs','runs'),get('/v1/devices'),get('/v1/materials')])
 const unchanged=loaded&&!failed&&JSON.stringify([runs,ds.devices,m])===JSON.stringify([all,devices,materials])
 lastUpdate=Date.now()
 if(unchanged){document.querySelector('.titlebar button').innerHTML=I('pulse')+'更新于 '+stamp(lastUpdate);return}
 all=runs;devices=ds.devices;materials=m;loaded=true;failed=false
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
function openDoc(i){
 const list=materials.filter(d=>d.stage===i)
 show('BuildFlow · '+full[i],phasebar('openDoc',i)+(list.map(material).join('')||blank('此阶段暂无已归档文档'))+(i===1||i===2?'<p><a class="link" href="/demo" target="_blank" rel="noopener">打开交互原型</a></p>':'')+'<p class="minor">文档核验与阶段验收分别记录。关联的私人材料由飞书控制访问权限。</p>')
}
let focusRun,events
async function openRun(index,stage){
 const serial=++detailRequest,t=current[index]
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
 show('执行详情',`<div class="detail"><div class="line"><b>${esc(t.project)}</b>${badge(t.state)}</div><div class="facts">${[['Trace',t.run],['设备',t.device],['研发模式',modes[t.mode]],['累计 Token',t.tokens??'未知'],['首次事件',stamp(t.started)],['最近事件',stamp(t.occurred)]].map(([k,v])=>`<div><small>${k}</small>${esc(v)}</div>`).join('')}</div></div>
 ${t.previousRun?`<p>上一轮 ${prev?`<button class="link" onclick="previous()">${esc(t.previousRun)}</button>`:esc(t.previousRun)}</p>`:''}
 ${t.missing?`<p class="missing">缺少 ${t.missing} 个序号，等待补报。</p>`:''}
 <h3 class="spacer">阶段记录</h3>${full.map((n,i)=>{
 const rows=events.filter(e=>e.kind==='stage'&&e.stage===i),s=rows.at(-1)?.state||'unknown'
 return `<button class="stage inspect" onclick="phase(${i})"><em>${n}</em>${badge(s)}<span class="minor" style="margin-left:auto">${rows.length?new Set(rows.map(e=>e.attempt)).size+' 轮':'—'}</span>${I('right')}</button>`
 }).join('')}<div class="foot">只读快照 · 请在 Codex 中处理确认和重试</div>`)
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
 const elapsed=rows[0]?.state==='running'&&['done','completed','failed'].includes(latest.state)?latest.occurred-rows[0].occurred:null
 show('阶段详情',`<div class="line spacer"><button class="link" onclick="overview()">返回执行详情</button><small>${esc(focusRun.project)}</small></div>${phasebar('phase',i)}
 <div class="line"><h2>${full[i]}</h2>${badge(latest?.state||'unknown')}</div>
 <div class="rounds spacer">${attempts.map(a=>`<button class="${a===n?'chosen':''}" onclick="phase(${i},${a})">第 ${a} 轮</button>`).join('')}</div>
 ${!latest?blank('未采集到本阶段的执行记录'): `<div class="detail"><div class="line"><b>${reasons[latest.reasonCode]||labels[latest.state]}</b><span>${elapsed===null?'耗时未知':duration(elapsed)}</span></div>${latest.revision?'<small>代码版本 '+esc(latest.revision)+'</small>':''}</div>`}
 <h3 class="spacer">阶段产物</h3>${[...links.values()].map(material).join('')||'<p class="minor">暂无关联产物</p>'}
 ${related.length?'<h3 class="spacer">项目参考资料</h3>'+related.map(material).join(''):''}
 <h3 class="spacer">执行事件</h3>${rows.map(e=>`<div class="log"><time>${stamp(e.occurred)}</time>${labels[e.state]} ${reasons[e.reasonCode]||''}</div>`).join('')}`)
}
render();refresh()
setInterval(()=>{if(!document.hidden&&!$('modal').open&&!['INPUT','SELECT'].includes(document.activeElement.tagName))refresh()},5000)
