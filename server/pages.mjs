import {readFileSync} from 'node:fs'
const read=f=>readFileSync(new URL(f,import.meta.url),'utf8')
export const demo=read('public/index.html')
const ui=read('live.js')
const css=read('live.css')
const scaffold=demo.slice(0,demo.indexOf('const projects='))
const logo=demo.match(/<svg width="32".*?<\/svg>BuildFlow/)[0]
export const live=scaffold.replace('</style>',css+'</style>').replace('const states=','const demoLabels=')+ui.replace('<!--BRAND-->',logo)+'</script></body></html>'
