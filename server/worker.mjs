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
 if(path.startsWith('/v1/')||path==='/mcp'){
  if(path==='/v1/events'&&limited(request))return new Response(null,{status:429,headers:{'retry-after':'60'}})
  return api(request,env,owner)
 }
 if(path==='/dev'&&!owner)return new Response(null,{status:401})
 if(!['/','/dev','/demo','/demo/'].includes(path))return new Response(null,{status:404})
 return new Response((path==='/'||path==='/dev')&&owner?live:demo,{headers:{
  'content-type':'text/html;charset=utf-8','cache-control':'private, no-store','referrer-policy':'no-referrer',
  'x-robots-tag':'noindex,nofollow','x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
 }})
}}
