import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('.',import.meta.url))
const {outputFiles}=buildSync({
 absWorkingDir:root, entryPoints:['flow.jsx'], bundle:true, write:false,
 outdir:'../dist/graph', minify:true, legalComments:'inline', charset:'utf8',
 define:{'process.env.NODE_ENV':'"production"'}
})
const resource=ext=>outputFiles.find(f=>f.path.endsWith('.'+ext)).text
export const script=resource('js').replaceAll('</script','<\\/script')
export const styles=resource('css')
