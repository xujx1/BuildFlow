CREATE TABLE `artifacts` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`stage` integer NOT NULL,
	`attempt` integer NOT NULL,
	`doc` text NOT NULL,
	`version` integer NOT NULL,
	`sync` text NOT NULL,
	`url` text,
	`received` integer NOT NULL,
	`seq` integer NOT NULL,
	PRIMARY KEY(`owner`, `project`, `device`, `run`, `stage`, `attempt`, `doc`, `version`)
);
--> statement-breakpoint
CREATE INDEX `recent_artifacts` ON `artifacts` (`owner`,`project`,`received`);--> statement-breakpoint
CREATE TABLE `node_attempts` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`stage` integer NOT NULL,
	`attempt` integer NOT NULL,
	`state` text NOT NULL,
	`started` integer,
	`occurred` integer NOT NULL,
	`elapsed` integer,
	`trace` text,
	`seq` integer NOT NULL,
	`version` integer,
	PRIMARY KEY(`owner`, `project`, `device`, `run`, `stage`, `attempt`)
);
--> statement-breakpoint
CREATE TABLE `project_knowledge` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`product` text NOT NULL,
	`summary` text NOT NULL,
	`url` text,
	`occurred` integer NOT NULL,
	PRIMARY KEY(`owner`, `project`, `device`, `run`, `seq`)
);
--> statement-breakpoint
CREATE INDEX `knowledge_search` ON `project_knowledge` (`owner`,`project`,`product`,`occurred`);--> statement-breakpoint
CREATE TABLE `nodes` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`stage` integer NOT NULL,
	`attempt` integer NOT NULL,
	`state` text NOT NULL,
	`seq` integer NOT NULL,
	PRIMARY KEY(`owner`, `project`, `device`, `run`, `stage`)
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`updated` integer NOT NULL,
	PRIMARY KEY(`owner`, `project`)
);
--> statement-breakpoint
CREATE TABLE `node_relations` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`stage` integer NOT NULL,
	`attempt` integer NOT NULL,
	`seq` integer NOT NULL,
	`from_stage` integer NOT NULL,
	`from_attempt` integer NOT NULL,
	`kind` text NOT NULL,
	`source` text NOT NULL,
	`reason` text,
	`occurred` integer NOT NULL,
	`inferred` integer NOT NULL,
	PRIMARY KEY(`owner`, `project`, `device`, `run`, `seq`)
);
--> statement-breakpoint
CREATE TABLE `requirements` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`session` text NOT NULL,
	`title` text,
	PRIMARY KEY(`owner`, `project`, `session`)
);
--> statement-breakpoint
CREATE TABLE `node_reviews` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`stage` integer NOT NULL,
	`attempt` integer NOT NULL,
	`seq` integer NOT NULL,
	`score` integer,
	`quality` integer,
	`passed` integer,
	`rubric` integer,
	`metric` text NOT NULL,
	`occurred` integer NOT NULL,
	PRIMARY KEY(`owner`, `project`, `device`, `run`, `seq`)
);
--> statement-breakpoint
CREATE INDEX `reviews_by_turn` ON `node_reviews` (`owner`,`project`,`device`,`run`,`stage`,`attempt`);--> statement-breakpoint
CREATE TABLE `requirement_runs` (
	`owner` text NOT NULL,
	`project` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`session` text,
	`event_count` integer NOT NULL,
	`occurred` integer,
	`state` text,
	`stage` integer,
	`product` text,
	`started` integer,
	`origin` integer,
	`receipt` text,
	`session_count` integer NOT NULL,
	`missing` integer NOT NULL,
	`tokens` integer,
	`previous_run` text,
	`evidence` text,
	`mode` text,
	`category` text,
	`reason` text,
	PRIMARY KEY(`owner`, `project`, `device`, `run`)
);
--> statement-breakpoint
CREATE INDEX `by_session` ON `requirement_runs` (`owner`,`project`,`session`,`occurred`);--> statement-breakpoint
CREATE INDEX `by_activity` ON `requirement_runs` (`owner`,`project`,`occurred`);