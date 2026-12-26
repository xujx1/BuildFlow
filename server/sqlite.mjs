import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync} from 'node:fs'
export function database(filename){
 const db=new DatabaseSync(filename)
 const dir=new URL('../drizzle/',import.meta.url)
 db.exec('PRAGMA busy_timeout=5000;CREATE TABLE IF NOT EXISTS versions(name TEXT PRIMARY KEY)')
 for(const file of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort()){
  if(db.prepare('SELECT name FROM versions WHERE name=?').get(file))continue
  db.exec('BEGIN IMMEDIATE')
  try{db.exec(readFileSync(new URL(file,dir),'utf8'));db.prepare('INSERT INTO versions VALUES(?)').run(file);db.exec('COMMIT')}
  catch(e){db.exec('ROLLBACK');throw e}
 }
 return {close:()=>db.close(),batch(statements){
  db.exec('BEGIN IMMEDIATE')
  try{
   const results=statements.map(s=>s.run())
   db.exec('COMMIT')
   return results
  }catch(e){db.exec('ROLLBACK');throw e}
 },prepare(sql){
  const st=db.prepare(sql)
  return {bind(...args){return {run:()=>({meta:st.run(...args)}),first:()=>st.get(...args),all:()=>({results:st.all(...args)})}}}
 }}
}
