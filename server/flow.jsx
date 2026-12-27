import React,{useState,useMemo,useRef,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {ReactFlow,ViewportPortal,Background,Handle,MarkerType,Position,ReactFlowProvider,useReactFlow,useViewport} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './flow.css'

const L=(zh,en)=>document.documentElement.lang==='zh-CN'?zh:en
const paths=[
 'M3 5h7l3 3h8v12H3zM3 12h18',
 'M5 3h10l4 4v14H5zM14 3v6h5M9 12h6M9 16h4',
 'M3 4h18v16H3zM3 9h18M10 9v11',
 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
 'M9 4H5v17h14V4h-4M9 2h6v5H9zM8 14l3 3 5-6',
 'm7 6-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
 'M12 2 3 6v6q1 6 9 10 8-4 9-10V6zM8 12l3 3 5-6',
 'M9 15c1-8 7-12 12-12 0 6-3 11-12 12zM10 10 6 9l-4 4 6 1M15 14l1 4-4 4-1-6M7 17l-4 4M16 8h.5',
 'M3 4h18v5H3zM5 9v12h14V9M10 13h4'
]
const glyph={
 plus:'M5 12h14M12 5v14',minus:'M5 12h14',fit:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',reset:'M3 10a9 9 0 1 1 2 8M3 4v6h6',
 doc:paths[1],ok:'m5 12 5 5 9-10',expand:'M4 10V4h6M14 4h6v6M4 14v6h6m4 0h6v-6',shrink:'M10 4v6H4m10-6v6h6M4 14h6v6m4 0v-6h6'
}
function Icon({symbol,size=17}){
 return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinejoin="round" strokeLinecap="round"><path d={glyph[symbol]||paths[symbol]}/></svg>
}
const stateNames={done:L("已完成","Completed"),completed:L("已完成","Completed"),failed:L("异常","Failed"),waiting:L("待确认","Needs review"),running:L("执行中","Running"),skipped:L("已跳过","Skipped"),unknown:L("未采集","No data"),idle:L("未开始","Not started"),evidence:L("有历史资料","History")}
function Stage({data:d,sourcePosition,targetPosition}){
 return <div className={'bf-card bf-'+d.status+(d.hot?' hot':'')}>
  {d.stage>0&&<Handle position={targetPosition} type="target"/>}
  <div className="bf-row"><code>S{d.stage}</code><span className="bf-tag">{d.label||stateNames[d.status]}</span></div>
  <strong>{d.name}</strong>
  <div className="bf-row bf-foot">
   <span>{d.past&&<small title={L("取自更早的执行","From an earlier run")}>{L("历史","Past")} </small>}{d.version?'v'+d.version:d.attempt?L("第 ","Round ")+d.attempt+L(" 轮"," "):'—'}</span>
   {d.docs>0&&<span className="bf-doc" title={L("已核验产物","Verified artifacts")}><Icon symbol="doc" size={13}/>{d.docs}</span>}
   {d.trace&&<a className="nodrag nopan" href={d.trace} target="_blank" rel="noopener noreferrer"
     title={L("查看该节点所属执行的 Trace","Open stage Trace")} aria-label={d.name+' Trace'} onClick={e=>e.stopPropagation()}>Trace ↗</a>}
  </div>
  {d.stage<8&&<Handle position={sourcePosition} type="source"/>}
 </div>
}
const types={stage:Stage}
const {Left,Right,Bottom,Top}=Position
function layout(stages,narrow,positions,hot){
 // Keep BuildFlow's serial dependencies, including the separate prototype stage.
 const coordinates=[[0,0],[0,2],[1,1],[2,1],[3,0],[3,2],[4,1],[5,1],[6,1]]
 const nodes=stages.map((d,i)=>{
  const row=Math.floor(i/3),col=i%3
  const [x,y]=narrow?[col===1?1:row%2?2-col:col,row]:coordinates[i]
  const sourcePosition=narrow?(col===2?Bottom:row%2?Left:Right):[0,4].includes(i)?Bottom:Right
  const targetPosition=narrow?(!col?Top:row%2?Right:Left):[1,5].includes(i)?Top:Left
  return {id:String(i),type:'stage',width:168,height:116,sourcePosition,targetPosition,
   position:positions[i]||{x:x*(narrow?212:216),y:y*(narrow?190:98)},
   data:{...d,stage:i,hot:hot?.fromStage===i||hot?.stage===i},ariaLabel:d.name+' · '+(d.label||stateNames[d.status])}
 })
 const edges=stages.slice(1).map((d,i)=>({
  id:'flow-'+i,source:String(i),target:String(i+1),animated:d.status==='running',
  style:{stroke:'#7c94b5',strokeWidth:2.2},markerEnd:{type:MarkerType.ArrowClosed,color:'#7c94b5',width:14,height:14}
 }))
 return {nodes,edges}
}
function routesFor(records){
 const groups=new Map()
 for(const r of records){
  const key=r.fromStage+'-'+r.stage
  if(!groups.has(key))groups.set(key,{key,fromStage:r.fromStage,stage:r.stage,list:[]})
  groups.get(key).list.push(r)
 }
 return [...groups.values()].map(r=>({...r,title:`S${r.fromStage} → S${r.stage} · ${r.list.length} ${L("次","×")}`}))
}
function routeGeometry(nodes,r,lanes){
 const a=nodes[r.fromStage],b=nodes[r.stage]
 const center=node=>node.position.x+node.width/2
 const bottom=node=>node.position.y+node.height
 const minY=Math.min(...nodes.map(n=>n.position.y)),maxY=Math.max(...nodes.map(bottom))
 const low=a.position.y+b.position.y>minY+maxY-a.height
 const side=low?1:-1,port=n=>low?bottom(n):n.position.y
 let x=center(a),u=center(b)
 if(Math.abs(x-u)<55){x+=48;u-=48}
 const y=port(a),v=port(b)
 const lane=lanes[low?'bottom':'top']++
 const track=(low?maxY:minY)+side*(42+lane*40)
 // When the endpoints face opposite ways, walk around their column in the gap.
 function leg(node,px,py,offset){
  const blocked=nodes.some(n=>n!==node&&px>n.position.x&&px<n.position.x+n.width&&(n.position.y-node.position.y)*side>0)
  const edge=blocked?node.position.x+(offset?node.width+17:-17):px
  return [[px,py],[px,py+side*18],[edge,py+side*18],[edge,track]]
 }
 const end=leg(b,u,v+side*4,false)
 const points=[...leg(a,x,y,true),...end.reverse()]
 const labelX=(x+u)/2
 return {...r,x,y,track,labelX,path:points.map(([a,b],i)=>(i?'L':'M')+a+' '+b).join(' ')}
}
function Routes({paths,open,leave}){
 return <ViewportPortal><svg width="1" height="1" className="bf-loops">
 <marker id="bf-tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path fill="#dc5e18" d="M0 0L10 5L0 10Z"/></marker>
 {paths.map(r=><g key={r.key} role="button" className="bf-route nopan" tabIndex={0} aria-label={r.title}
  onMouseEnter={e=>open(r,e)} onMouseLeave={leave} onFocus={e=>open(r,e)} onBlur={leave}
  onClick={e=>{e.stopPropagation();open(r,e,true)}} onKeyDown={e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();open(r,e,true)}}}>
   <path d={r.path} stroke="transparent" strokeWidth="18" fill="none"/>
   <path className="bf-return" d={r.path} stroke="#df6019" strokeWidth="3" strokeDasharray="8 5" fill="none" markerEnd="url(#bf-tip)"/>
   <circle cx={r.x} cy={r.y} r="4.5" fill="#df6019"/>
   <rect x={r.labelX-72} y={r.track-16} width="144" height="32" rx="16" fill="#fff3e6" stroke="#da5b11"/>
   <text x={r.labelX} y={r.track+5} textAnchor="middle" fontWeight="600" fontSize="15" fill="#99400e">{r.title}</text>
 </g>)}
 </svg></ViewportPortal>
}
function Reason({r}){
 return <span><b className={'actor '+r.source}>{r.sourceLabel}</b>{r.cause}{r.inferred?L("（按事件顺序推断）"," (inferred from events)"):''}</span>
}
function History({item}){
 const {returns:rows,sequence}=item
 const counts=key=>rows.filter(r=>r.source===key).length
 return <div className="bf-reasons">
  <div className="bf-tally"><b>{L("重开","Reopened")} {rows.length} {L("次","")}</b>{L("跨节点","Across stages")} {rows.filter(r=>r.stage!==r.fromStage).length} {L("次","")}　{L("人工","Human")} {counts('human')} {L("次","")} · AI {counts('ai')} {L("次","")}
    {counts('unknown')>0&&L(" · 来源未记录 "," · Unknown source ")+counts('unknown')+L(" 次"," times")}</div>
  <div className="bf-stream">{rows.map((r,i)=><div key={i} className="bf-line">
   <time>{r.time}</time><strong>{r.stage===r.fromStage?L("重试","Retry"):L("回退","Return")}　S{r.fromStage} → S{r.stage}</strong><Reason r={r}/>
   <details><summary>{L("轮次与依据","Attempts and evidence")}</summary>
   <button onClick={()=>item.stage(r.fromStage,r.fromAttempt,r.index)}>{r.fromLabel}</button> →
   <button onClick={()=>item.stage(r.stage,r.attempt,r.index)}>{r.toLabel}</button></details>
  </div>)}</div>
  {sequence.length>0&&<details><summary>{L("执行顺序记录","Execution timeline")}</summary><div className="bf-stream">{sequence.map((r,i)=>
   <button key={i} className="bf-event" onClick={()=>item.stage(r.stage,r.attempt,r.index)}>{r.time}　 S{r.stage} · {item.stages[r.stage].name}　 {L("第","Round")} {r.attempt} {L("轮","")}　 {r.label}</button>)}</div></details>}
 </div>
}
function Canvas({item,wide,toggle}){
 const container=useRef(null),timer=useRef(null)
 const [size,setSize]=useState({width:0,height:0})
 const [visible,setVisible]=useState(()=>!!(item.inline&&history.state?.showOrder)),[tip,setTip]=useState(null)
 useEffect(()=>{
  if(item.inline&&history.state?.showOrder)history.replaceState({...history.state,showOrder:false},'',location.href)
 },[item.inline])
 const flow=useReactFlow()
 const {zoom}=useViewport()
 const narrow=size.width<961
 const [positions,setPositions]=useState({})
 const paths=useMemo(()=>visible?routesFor(item.returns):[],[visible,item])
 const route=paths.find(r=>r.key===tip?.key)
 const graph=useMemo(()=>layout(item.stages,narrow,positions,route),[item,narrow,positions,route])
 const lanes={top:0,bottom:0}
 const lines=paths.map(r=>routeGeometry(graph.nodes,r,lanes))
 function hold(){clearTimeout(timer.current)}
 function hide(){hold();setTip(null)}
 function leave(){hold();timer.current=setTimeout(()=>setTip(t=>t?.pin?t:null),230)}
 function open(r,e,pin=false){
  hold()
  const rect=e.currentTarget.querySelector('rect').getBoundingClientRect(),box=container.current.getBoundingClientRect()
  const w=Math.min(346,box.width-16),x=rect.left-box.left
  const padding=Math.min(80,Math.max(14,box.width-x-rect.width-w-10))
  const left=(x+w+rect.width+30<box.width)?x+rect.width+padding:Math.max(8,x-w-50)
  const top=box.width<600?(rect.top-box.top>box.height/2?6:box.height-192):Math.max(8,Math.min(box.height-200,rect.top-box.top-8))
  setTip(prev=>({key:r.key,left,top,pin:pin||Boolean(prev?.pin&&prev.key===r.key)}))
 }
 useEffect(()=>{
  const observer=new ResizeObserver(([entry])=>{const {width,height}=entry.contentRect;if(width&&height)setSize(prev=>prev.width===width&&prev.height===height?prev:{width,height})})
  observer.observe(container.current)
  return ()=>{observer.disconnect();hold()}
 },[])
 useEffect(()=>{setPositions({});hide()},[narrow])
 useEffect(()=>{
  const close=e=>{
   if(e.key!=='Escape'||document.querySelector('dialog[open]'))return
   if(tip)hide()
   else if(wide)toggle()
   else setVisible(false)
  }
  window.addEventListener('keydown',close)
  return ()=>window.removeEventListener('keydown',close)
 },[tip,wide,toggle])
 function fit(reset=false){
  const points=reset?layout(item.stages,narrow,{},null).nodes:graph.nodes
  const x=Math.min(...points.map(n=>n.position.x)),y=Math.min(...points.map(n=>n.position.y))-lanes.top*40-(lanes.top?25:0)
  const w=Math.max(...points.map(n=>n.position.x+n.width))-x
  const h=Math.max(...points.map(n=>n.position.y+n.height))-y+lanes.bottom*40+(lanes.bottom?25:0)
  const z=Math.min(1.16,(size.width-26)/w,(size.height-28)/h)
  flow.setViewport({x:(size.width-w*z)/2-x*z,y:(size.height-h*z)/2-y*z,zoom:z})
 }
 useEffect(()=>{
  if(!size.width)return
  const id=requestAnimationFrame(()=>fit())
  return ()=>cancelAnimationFrame(id)
 },[size,lanes.top,lanes.bottom])
 function ctrl(label,icon,action){
  return <button title={label} aria-label={label} onClick={action}>{icon?<Icon symbol={icon}/>:label}</button>
 }
 return <>
 <div className="bf-bar"><strong>{L("执行状态","Run status")}</strong><span>{L("交付依赖","Dependencies")}</span>
 {lines.length>0&&<span className="bf-dashed">{L("节点回退","Returns")}</span>}
 {item.inline&&size.width>0&&<button className="bf-toggle" aria-expanded={visible} onClick={()=>{hide();setVisible(!visible)}}>{L("执行顺序","Execution order")} · {L("重开","Reopened")} {item.returns.length} {L("次","")}</button>}
 <div className="bf-ctrl">
 {ctrl(L("缩小","Zoom out"),'minus',()=>flow.zoomOut())}<span>{Math.round(zoom*100)}%</span>{ctrl(L("放大","Zoom in"),'plus',()=>flow.zoomIn())}
 {ctrl(L("适应画布","Fit"),null,()=>fit())}{ctrl(L("恢复节点布局","Reset layout"),'reset',()=>{setPositions({});fit(true)})}
 {ctrl(wide?L("退出大图","Exit full view"):L("展开大图","Expand"),wide?'shrink':'expand',toggle)}
 </div></div>
 <div ref={container} className="bf-canvas">
 {size.width>0&&<ReactFlow {...graph} nodeTypes={types} minZoom={0.2} maxZoom={2.5}
  nodesConnectable={false} edgesFocusable={false} edgesReconnectable={false} deleteKeyCode={null} zoomOnDoubleClick={false}
  zoomOnScroll={false} preventScrolling={false} nodeClickDistance={5}
  onPaneClick={hide} onMoveStart={event=>{if(event?.isTrusted)hide()}}
  onNodesChange={changes=>{
   const moved=changes.filter(c=>c.type==='position'&&c.position)
   if(moved.length)setPositions(last=>({...last,...Object.fromEntries(moved.map(c=>[c.id,c.position]))}))
  }}
  onNodeClick={(_,node)=>{hide();item.stage(+node.id)}}
  onKeyDown={e=>{const node=e.target.closest('.react-flow__node');if(node&&!e.target.closest('a')&&['Enter',' '].includes(e.key)){e.preventDefault();item.stage(+node.dataset.id)}}}>
  <Background color="#cbd8eb" gap={18} size={1.2}/>
  {lines.length>0&&<Routes paths={lines} open={open} leave={leave}/>}
 </ReactFlow>}
 {route&&<aside className="bf-tip" style={{left:tip.left,top:tip.top}} onMouseEnter={hold} onMouseLeave={leave}>
 <header>S{route.fromStage} → S{route.stage} · {L("重开","Reopened")} {route.list.length} {L("次","")} <button aria-label={L("关闭回退详情","Close return details")} onClick={hide}>×</button></header>
 {route.list.map((r,i)=><div key={i}><time>{r.time}</time><Reason r={r}/></div>)}</aside>}
 </div>
 {visible&&<History item={item}/>}
 </>
}
function Board({item}){
 const [wide,setWide]=useState(false)
 const focus=item.stages[item.index]
 useEffect(()=>{
  if(!wide)return
  document.body.classList.add('bf-expanded')
  return ()=>document.body.classList.remove('bf-expanded')
 },[wide])
 return <section className={'box bf-wrap'+(wide?' bf-wide':'')}>
 {!item.inline&&<div className="bf-detailhead">
  <div className="bf-row">
   <div className="bf-name"><h2>{item.name}</h2><span className={'bf-tag bf-'+item.status}>{item.label||stateNames[item.status]}</span></div>
   <button className="link" onClick={item.detail}>{L("执行详情","Run details")} <span aria-hidden="true">›</span></button>
  </div>
  <p className="bf-summary">{item.trace}</p>
  <div className="bf-context">
   <span>{L("当前阶段","Current stage")} <b>{focus?.name||'—'}</b></span>
   <span>{L("耗时","Duration")} <b data-start-ms={item.clockStart}>{item.elapsed}</b></span>
   <span>{L("需求","Request")} Token <b>{item.tokens}</b></span>
  </div>
 </div>}
 <div className="bf-heading"><h2>{L("节点与交付物","Stages and artifacts")}</h2><small>{L("点击节点查看详情，点击","Select a stage for details or")} Trace {L("查看执行链路","for the execution trace")}</small><small>{L("最近更新","Updated")}　{item.time}</small></div>
 <ReactFlowProvider><Canvas item={item} wide={wide} toggle={()=>setWide(!wide)}/></ReactFlowProvider>
 </section>
}
const host=document.createElement('div')
const root=createRoot(host)
window.buildFlowGraph=(table,items)=>{
 const item=items?.[0]
 if(!table||!item){root.render(null);host.remove();return}
 table.hidden=true
 table.before(host)
 root.render(<Board key={item.key} item={item}/>)
}
