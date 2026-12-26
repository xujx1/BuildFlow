import {readFileSync} from 'node:fs'
import {script,styles} from './graph-assets.mjs'
const read=f=>readFileSync(new URL(f,import.meta.url),'utf8')
const template=read('public/index.html')
const ui=read('quality.mjs').replace('export function quality','function quality')+'\n'+read('insights.js')+'\n'+read('live.js')
const css=read('live.css')
const scaffold=template.slice(0,template.indexOf('const projects='))
const logo=template.match(/<svg width="32".*?<\/svg>BuildFlow/)[0]
function insertFlow(html){
 return html.replace('</head>',()=>'<style>'+styles+'</style></head>')
  .replace('<script>',()=>'<script>'+script+'</script><script>')
}
export const demo=insertFlow(template)
export const live=insertFlow(scaffold.replace('</style>',css+'</style>').replace('const states=','const demoLabels=')+ui.replace('<!--BRAND-->',logo)+'</script></body></html>')
