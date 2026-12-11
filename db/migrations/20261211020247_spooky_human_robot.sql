CREATE TABLE `patches` (
	`id` text PRIMARY KEY NOT NULL,
	`patch` text NOT NULL,
	`prompts` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
