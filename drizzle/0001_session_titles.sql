CREATE TABLE `session_titles` (
	`owner` text NOT NULL,
	`session` text NOT NULL,
	`title` text NOT NULL,
	PRIMARY KEY(`owner`, `session`)
);
