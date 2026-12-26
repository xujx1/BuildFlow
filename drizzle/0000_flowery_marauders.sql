CREATE TABLE `events` (
	`owner` text NOT NULL,
	`device` text NOT NULL,
	`run` text NOT NULL,
	`seq` integer NOT NULL,
	`occurred` integer NOT NULL,
	`received` integer NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`owner`, `device`, `run`, `seq`),
	CONSTRAINT "valid_seq" CHECK("events"."seq" >= 1),
	CONSTRAINT "valid_time" CHECK("events"."occurred">=0 AND "events"."received">=0),
	CONSTRAINT "valid_payload" CHECK(json_valid("events"."payload"))
);
--> statement-breakpoint
CREATE INDEX `recent_events` ON `events` (`owner`,`received`);