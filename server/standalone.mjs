import {catchUp} from './projection.mjs'
import {database} from './sqlite.mjs'
import {listen} from './local.mjs'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export function seed(db){
 const anchor=Date.now()-2845000
 for(const [i,name] of ['书架 · 阅读进度同步','旅行手账 · 离线地图','日程 · 周末提醒'].entries()){
  const p='Playground',sessionId='bf-'+String(i+1).repeat(32)
  db.prepare('INSERT INTO session_titles VALUES(?,?,?)').bind('primary',sessionId,name).run()
  let seq=0
  const add=(stage,state,attempt=1,extra={})=>{
   const time=anchor-86400000*i+ ++seq*127000
   db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?,?)').bind('primary','Sample','sample'+i,seq,time,time,JSON.stringify({kind:'stage',stage,state,mode:'standard',attempt,project:p,sessionId,product:'c',...extra})).run()
  }
  for(let j=0;j<9;j++){
   add(j,'running')
   if(i===1&&j===4)break
   if(i===2&&j===1){add(j,'waiting',1,{reasonCode:'approval'});break}
   if(j===6){add(6,'failed',1,{reviewerScore:60,reviewerPassed:false,reasonCode:'review'});add(5,'running',2,{fromStage:6,fromAttempt:1,changeCode:'return'});add(5,'done',2);add(6,'running',2)}
   add(j,j===8?'completed':'done',j===6?2:1,{quality:100,reviewerScore:100,reviewerPassed:true})
  }
 }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const [mode,profile,project]=process.argv.slice(2)
 if(mode==='doctor'){
  database(':memory:').close()
  console.log('SQLite ready · Node '+process.version)
 }else{
  const demo=mode==='demo'
  if(!demo && (mode!=='serve'||!profile||!project||!process.env.BF_KEY))throw Error('Use scripts/bf.py')
  const file=profile+'/port'
  const port=demo||!existsSync(file)?0:Number(readFileSync(file,'utf8'))
  const db=database(demo?':memory:':profile+'/server.sqlite')
  if(demo){
   seed(db)
   // Finish the sample projection before a client calls the read-only MCP tool.
   while(!await catchUp(db,'primary')){}
  }
  const server=await listen(db,port,demo?'':process.env.BF_KEY,[],project)
  const bound=server.address().port
  if(!demo&&!port)writeFileSync(file,String(bound),{flag:'wx',mode:0o600})
  console.log('http://127.0.0.1:'+bound+(demo?'/dev':'/'))
 }
}
