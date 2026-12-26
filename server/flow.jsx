import React,{useState,useMemo,useRef,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {ReactFlow,Background,Handle,MarkerType,Position,ReactFlowProvider,useReactFlow,useViewport} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './flow.css'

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
 graph:'M2 9h6v6H2zM16 3h6v6h-6zM16 15h6v6h-6zM8 12h4M16 6h-4v12h4',
 list:'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',doc:paths[1],ok:'m5 12 5 5 9-10',expand:'M4 10V4h6M14 4h6v6M4 14v6h6m4 0h6v-6',shrink:'M10 4v6H4m10-6v6h6M4 14h6v6m4 0v-6h6'
}
function Icon({symbol,size=17}){
 return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinejoin="round" strokeLinecap="round"><path d={glyph[symbol]||paths[symbol]}/></svg>
}
const stateNames={done:'已完成',completed:'已完成',failed:'异常',waiting:'待确认',running:'执行中',skipped:'已跳过',unknown:'未采集',idle:'未开始',evidence:'有历史资料'}
const done=s=>s==='done'||s==='completed'
function Stage({data,sourcePosition,targetPosition}){
 const {stage,name,status,docs,short}=data
 return <div className={'bf-card bf-'+status}>
  {stage>0&&<Handle position={targetPosition} type="target"/>}
  <div className="bf-card-title"><span className="bf-icon"><Icon symbol={stage} size={19}/></span><strong>{short||name}</strong><span className="bf-num">{String(stage+1).padStart(2,'0')}</span></div>
  <div className="bf-meta"><span className="bf-status">{done(status)?<Icon symbol="ok" size={14}/>:<i/>}{stateNames[status]}</span>
  {docs>0&&<span className="bf-doc" title={docs+' 份关联资料'}><Icon symbol="doc" size={14}/>{docs}</span>}</div>
  {stage<8&&<Handle position={sourcePosition} type="source"/>}
 </div>
}
const types={stage:Stage}
const {Left,Right,Bottom,Top}=Position
const preferred={padding:{top:'24px',bottom:'62px',left:'4%',right:'4%'},maxZoom:1.2,minZoom:0.35}
function layout(data,dense,mobile,places){
 const cols=dense?3:5
 const w=mobile?134:204,h=mobile?98:102
 const x=w+(mobile?26:52),y=h+(mobile?40:65)
 const nodes=data.map((d,i)=>{
  const row=Math.floor(i/cols), col=i%cols,rev=row%2
  const px=(rev?cols-1-col:col)*x
  return {id:String(i),type:'stage',position:places[i]||{x:px,y:row*y},
   data:{...d,stage:i,short:mobile?d.compact:null},width:w,height:h,
   targetPosition:col===0?Top:rev?Right:Left,sourcePosition:col===cols-1?Bottom:rev?Left:Right,
   ariaLabel:[d.name,stateNames[d.status],d.docs?d.docs+' 份资料':''].filter(Boolean).join(' · ')}
 })
 const edges=data.slice(1).map((d,i)=>{
  const connected=done(data[i].status)&&!['unknown','idle','skipped','evidence'].includes(d.status)
  const color=connected?'#149c87':'#9faec4'
  return {id:'link'+i,source:String(i),target:String(i+1),type:'smoothstep',animated:d.status==='running',
   style:{stroke:color,strokeWidth:connected?2.3:1.8,strokeDasharray:connected?'':'5 4'},
   markerEnd:{type:MarkerType.ArrowClosed,color,width:16,height:16}}
 })
 return {nodes,edges}
}
function Actions({reset,wide,toggle}){
 const {zoomIn,zoomOut,fitView}=useReactFlow()
 const {zoom}=useViewport()
 function btn(label,icon,fn){
  return <button title={label} aria-label={label} onClick={fn}><Icon symbol={icon}/></button>
 }
 return <div className="bf-ctrl">
 {btn('缩小','minus',()=>zoomOut({duration:140}))}<span>{Math.round(zoom*100)}%</span>{btn('放大','plus',()=>zoomIn({duration:140}))}
 {btn('适应画布','fit',()=>fitView({...preferred,duration:200}))}
 {btn('恢复节点布局','reset',reset)}
 {btn(wide?'退出大图':'展开大图',wide?'shrink':'expand',toggle)}
 </div>
}
function Canvas({item,wide,toggle}){
 const container=useRef(null),places=useRef({})
 const [width,setWidth]=useState(0)
 const [epoch,setEpoch]=useState(0)
 const dense=width<900,mobile=width<550
 const flow=useReactFlow()
 const [positions,setPositions]=useState({})
 useEffect(()=>{
  const observer=new ResizeObserver(entries=>setWidth(Math.round(entries[0].contentRect.width)))
  observer.observe(container.current)
  return ()=>observer.disconnect()
 },[])
 useEffect(()=>{
  places.current={};setPositions({});setEpoch(e=>e+1)
 },[dense,mobile])
 useEffect(()=>{
  if(!width)return
  const handle=requestAnimationFrame(()=>flow.fitView({...preferred,padding:mobile?{top:'15px',bottom:'58px',left:'3%',right:'3%'}:preferred.padding}))
  return ()=>cancelAnimationFrame(handle)
 },[width,wide,epoch])
 const graph=useMemo(()=>layout(item.stages,dense,mobile,positions),[item,dense,mobile,positions])
 return <div className="bf-canvas" ref={container}>
 {width>0&&<ReactFlow {...graph} nodeTypes={types} fitView fitViewOptions={{...preferred,padding:mobile?{top:'15px',bottom:'58px',left:'3%',right:'3%'}:preferred.padding}} minZoom={0.32} maxZoom={2}
  nodesConnectable={false} edgesFocusable={false} edgesReconnectable={false} deleteKeyCode={null} zoomOnDoubleClick={false}
  zoomOnScroll={false} preventScrolling={false} panOnDrag={true} nodeClickDistance={5}
  onNodeDragStop={(_,node)=>{places.current[node.id]=node.position;setPositions({...places.current})}}
  onNodesChange={changes=>{if(changes.some(c=>c.type==='position'&&c.position)){
    for(const c of changes)if(c.type==='position'&&c.position)places.current[c.id]=c.position
    setPositions({...places.current})
  }}}
  onNodeClick={(_,node)=>item.stage(+node.id)}
  onKeyDown={e=>{const node=e.target.closest('.react-flow__node');if(node&&['Enter',' '].includes(e.key)){e.preventDefault();item.stage(+node.dataset.id)}}}
  attributionPosition="bottom-left">
  <Background color="#cdd7e4" gap={18} size={1.1}/>
  <Actions wide={wide} toggle={toggle} reset={()=>{places.current={};setPositions({});setEpoch(e=>e+1)}}/>
 </ReactFlow>}
 </div>
}
function Board({items,table}){
 const [mode,setMode]=useState('flow')
 const [chosen,choose]=useState('')
 const [opened,setOpened]=useState(false)
 const select=key=>{choose(key);setOpened(true)}
 const [compact,setCompact]=useState(()=>matchMedia('(max-width:760px)').matches)
 useEffect(()=>{
  const mq=matchMedia('(max-width:760px)')
  const resize=()=>setCompact(mq.matches)
  mq.addEventListener('change',resize)
  return ()=>mq.removeEventListener('change',resize)
 },[])
 const [wide,setWide]=useState(false)
 const item=items.find(d=>d.key===chosen)||items[0]
 const showDetail=mode==='flow'&&(!compact||opened)
 const focus=item.stages[item.index]||{}
 const picker=mode==='flow'&&!wide&&(!compact||!showDetail)
 const selectRow=(t)=>{select(t.key);setMode('flow')}
 useEffect(()=>{
  const onOpen=e=>{
   const t=items.find(t=>t.key===e.detail)
   if(t)selectRow(t)
  }
  window.addEventListener('buildflow:select',onOpen)
  return ()=>window.removeEventListener('buildflow:select',onOpen)
 },[items])
 useEffect(()=>{
  table.hidden=mode!=='list'
  return ()=>table.hidden=false
 },[table,mode])
 useEffect(()=>{
  if(!wide)return
  const close=e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))setWide(false)}
  window.addEventListener('keydown',close)
  document.body.classList.add('bf-expanded')
  return ()=>{document.body.classList.remove('bf-expanded');window.removeEventListener('keydown',close)}
 },[wide])
 return <div className={'bf-workspace'+(wide?' is-wide':'')+(mode==='list'?' tabular':'')}>
 {picker&&<aside className="box bf-picker">
  <div className="bf-heading"><h2>执行列表 <span className="count">{items.length}</span></h2>
   <button className="bf-listbtn" aria-label="列表" onClick={()=>setMode('list')} title="横向对比"><Icon symbol="list" size={16}/>对比</button>
  </div>
  <div className="bf-options">{items.map(t=><button key={t.key} className={'bf-entry bf-'+t.status} aria-current={!compact&&t===item?'true':undefined} onClick={()=>selectRow(t)}>
    <span className="bf-row"><b>{t.name}</b><span className={'bf-tag bf-'+t.status}>{stateNames[t.status]}</span></span>
    <span className="bf-summary">{t.trace}</span>
    <span className="bf-strip">{t.stages.map((s,i)=><i key={i} className={'bf-'+s.status} title={s.name+' · '+stateNames[s.status]}/>)}</span>
    <span className="bf-row bf-small"><span>{t.stages[t.index]?.name}</span><time>{t.time}</time></span>
  </button>)}</div>
 </aside>}
 {mode==='list'&&<div className="box bf-heading"><h2>执行对比 <span className="count">{items.length}</span></h2>
  <button className="bf-listbtn" onClick={()=>{setMode('flow');setOpened(false)}}><Icon symbol="graph"/>节点图</button></div>}
 {showDetail&&<section className={'box bf-wrap'+(wide?' bf-wide':'')}>
 <div className="bf-detailhead">
  <div className="bf-row">
   <div className="bf-name">{compact&&!wide&&<button className="bf-back" onClick={()=>setOpened(false)} aria-label="返回执行列表">‹</button>}
   <h2>{item.name}</h2><span className={'bf-tag bf-'+item.status}>{stateNames[item.status]}</span></div>
   <button className="link" onClick={item.detail}>执行详情 ›</button>
  </div>
  <p className="bf-summary">{item.trace}</p>
  <div className="bf-context"><span>当前阶段 <b>{focus.name||'—'}</b></span><span>耗时 <b>{item.elapsed}</b></span><span>Token <b>{item.tokens}</b></span></div>
 </div>
 <ReactFlowProvider key={item.key}><Canvas item={item} wide={wide} toggle={()=>setWide(!wide)}/></ReactFlowProvider>
 <div className="bf-help"><span><Icon symbol="doc" size={15}/>点击节点查看轮次和资料</span><span>{item.time}</span></div>
 </section>}
 </div>
}
const host=document.createElement('div')
const root=createRoot(host)
window.buildFlowGraph=(table,items)=>{
 if(!table||!items.length){root.render(null);host.remove();return}
 table.before(host)
 table.classList.add('bf-table')
 root.render(<Board items={items} table={table}/>)
}
