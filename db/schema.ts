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
