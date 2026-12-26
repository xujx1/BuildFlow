import {sqliteTable,text,integer,index,primaryKey,check} from 'drizzle-orm/sqlite-core'
import {sql} from 'drizzle-orm'
export const events=sqliteTable('events',{
 owner:text().notNull(),device:text().notNull(),run:text().notNull(),
 seq:integer().notNull(),occurred:integer().notNull(),received:integer().notNull(),
 payload:text().notNull()
},t=>[primaryKey({columns:[t.owner,t.device,t.run,t.seq]}),
 index('recent_events').on(t.owner,t.received),
 check('valid_seq',sql`${t.seq} >= 1`),check('valid_time',sql`${t.occurred}>=0 AND ${t.received}>=0`),
 check('valid_payload',sql`json_valid(${t.payload})`)])

export const titles=sqliteTable('session_titles',{
 owner:text().notNull(),session:text().notNull(),title:text().notNull()
},t=>[primaryKey({columns:[t.owner,t.session]})])

const str=()=>text().notNull(), num=()=>integer().notNull()
const scope=()=>({owner:str(),project:str()})
const execution=()=>({...scope(),device:str(),run:str()})
const step=()=>({...execution(),stage:num()})
const turn=()=>({...step(),attempt:num()})
export const projects=sqliteTable('projects',{...scope(),updated:num()},
 t=>[primaryKey({columns:[t.owner,t.project]})])
export const requirements=sqliteTable('requirements',{...scope(),session:str(),title:text()},
 t=>[primaryKey({columns:[t.owner,t.project,t.session]})])
export const runs=sqliteTable('requirement_runs',{
 ...execution(),session:text(),event_count:num(),occurred:integer(),state:text(),stage:integer(),
 product:text(),started:integer(),origin:integer(),receipt:text(),session_count:num(),missing:num(),
 tokens:integer(),previous_run:text(),evidence:text(),mode:text(),category:text(),reason:text()
},t=>[primaryKey({columns:[t.owner,t.project,t.device,t.run]}),
 index('by_session').on(t.owner,t.project,t.session,t.occurred),
 index('by_activity').on(t.owner,t.project,t.occurred)])
export const nodes=sqliteTable('nodes',{...step(),attempt:num(),state:str(),seq:num()},
 t=>[primaryKey({columns:[t.owner,t.project,t.device,t.run,t.stage]})])
export const attempts=sqliteTable('node_attempts',{
 ...turn(),state:str(),started:integer(),occurred:num(),elapsed:integer(),trace:text(),seq:num(),version:integer()
},t=>[primaryKey({columns:[t.owner,t.project,t.device,t.run,t.stage,t.attempt]})])
export const relations=sqliteTable('node_relations',{
 ...turn(),seq:num(),from_stage:num(),from_attempt:num(),kind:str(),source:str(),reason:text(),occurred:num(),inferred:num()
},t=>[primaryKey({columns:[t.owner,t.project,t.device,t.run,t.seq]})])
export const reviews=sqliteTable('node_reviews',{
 ...turn(),seq:num(),score:integer(),quality:integer(),passed:integer(),rubric:integer(),metric:str(),occurred:num()
},t=>[primaryKey({columns:[t.owner,t.project,t.device,t.run,t.seq]}),
 index('reviews_by_turn').on(t.owner,t.project,t.device,t.run,t.stage,t.attempt)])
export const artifacts=sqliteTable('artifacts',{
 ...turn(),doc:str(),version:num(),sync:str(),url:text(),received:num(),seq:num()
},t=>[primaryKey({columns:[t.owner,t.project,t.device,t.run,t.stage,t.attempt,t.doc,t.version]}),
 index('recent_artifacts').on(t.owner,t.project,t.received)])
export const knowledge=sqliteTable('project_knowledge',{
 ...execution(),seq:num(),kind:str(),product:str(),summary:str(),url:text(),occurred:num()
},t=>[primaryKey({columns:[t.owner,t.project,t.device,t.run,t.seq]}),
 index('knowledge_search').on(t.owner,t.project,t.product,t.occurred)])
