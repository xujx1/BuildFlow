import {api} from './api.mjs'
import {demo,live} from './pages.mjs'

// Only Sites' authenticated ingress may supply these headers. The loopback adapter strips them.
export function identity(request,env){
 const id=request.headers.get('oai-authenticated-user-id')
 if(!id)return null
 const email=request.headers.get('oai-authenticated-user-email')
 if(env.BF_OWNER && email && env.BF_OWNER.toLowerCase()===email.toLowerCase())return 'primary'
 return 'member:'+id
}
const limiter=new Map()
function limited(request){
 const key=request.headers.get('cf-connecting-ip')||'local'
 const minute=Math.floor(Date.now()/60000)
 const prev=limiter.get(key)
 if(!prev||prev.minute!==minute){
  if(limiter.size>=4096)limiter.clear()
  limiter.set(key,{minute,count:1})
  return false
 }
 return ++prev.count>180
}
export default {async fetch(request,env){
 const path=new URL(request.url).pathname
 const owner=identity(request,env)
 if(path.startsWith('/v1/')){
  if(path==='/v1/events'&&limited(request))return new Response(null,{status:429,headers:{'retry-after':'60'}})
  if(path==='/v1/materials'){
   if(!owner)return new Response(null,{status:401})
   const base=owner==='primary'?JSON.parse(env.BF_DOCS||'[]').map(d=>({...d,project:'BuildFlow'})):[]
   const {results}=await env.DB.prepare("SELECT device,run,payload FROM events WHERE owner=? AND json_extract(payload,'$.kind')='artifact' AND json_extract(payload,'$.sync')='verified' ORDER BY received DESC LIMIT 100").bind(owner).all()
   const combined=new Map()
   for(const {device,run,payload} of results){
    const d=JSON.parse(payload)
    if(!combined.has(d.url))combined.set(d.url,{...d,run,device})
   }
   for(const d of base)combined.set(d.url,d)
   return Response.json([...combined.values()],{headers:{'cache-control':'no-store'}})
  }
  return api(request,env,owner)
 }
 if(!['/','/demo','/demo/'].includes(path))return new Response(null,{status:404})
 return new Response(path==='/'&&owner?live:demo,{headers:{
  'content-type':'text/html;charset=utf-8','cache-control':'private, no-store','referrer-policy':'no-referrer',
  'x-robots-tag':'noindex,nofollow','x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
 }})
}}
