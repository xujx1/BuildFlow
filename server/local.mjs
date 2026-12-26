import {createServer} from 'node:http'
import {readFileSync,existsSync,mkdirSync} from 'node:fs'
import {database} from './sqlite.mjs'
import {digest} from './api.mjs'
import worker from './worker.mjs'
export async function listen(db,port=0,key='',docs=[],project='BuildFlow'){
 const env={DB:db,BF_OWNER:'loopback',BF_DOCS:JSON.stringify(docs),
  BF_DEVICES:JSON.stringify(key?{[await digest(key)]:{owner:'primary',project,device:'Local-Codex',skill:'buildflow'}}:{})}
 const server=createServer(async(req,res)=>{
  try{
   const host='127.0.0.1:'+server.address().port
   if(req.headers.host!==host||req.headers['sec-fetch-site']==='cross-site'||req.headers.origin&&req.headers.origin!=='http://'+host){
    res.writeHead(403).end();return
   }
   const headers=new Headers({'oai-authenticated-user-id':'local','oai-authenticated-user-email':'loopback'})
   for(const key of ['x-buildflow-key','content-type'])if(req.headers[key])headers.set(key,req.headers[key])
   const chunks=[]
   let length=0
   for await(const chunk of req){length+=chunk.length;if(length>4096){res.writeHead(413).end();return}chunks.push(chunk)}
   const r=await worker.fetch(new Request('http://'+host+req.url,{method:req.method,headers,body:chunks.length?Buffer.concat(chunks):undefined}),env)
   res.writeHead(r.status,Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()))
  }catch{res.writeHead(500).end()}
 })
 await new Promise((done,reject)=>server.once('error',reject).listen(port,'127.0.0.1',done))
 return server
}
if(import.meta.url===new URL('file://'+process.argv[1]).href){
 mkdirSync('.local',{recursive:true,mode:0o700})
 const docs=existsSync('.local/artifacts.json')?Object.values(JSON.parse(readFileSync('.local/artifacts.json'))).filter(d=>d.status==='verified').map(({stage,url,title})=>({stage,url,title})):[]
 const s=await listen(database('.local/server.sqlite'),Number(process.env.PORT||48763),process.env.BF_KEY,docs)
 console.log('http://127.0.0.1:'+s.address().port+'/')
}
