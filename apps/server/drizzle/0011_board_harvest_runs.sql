CREATE TABLE `board_harvest_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger` text NOT NULL,
	`sources_json` text NOT NULL,
	`dry_run` integer NOT NULL,
	`status` text NOT NULL,
	`reports_json` text DEFAULT '[]' NOT NULL,
	`error` text,
	`started_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `idx_board_harvest_runs_started_at` ON `board_harvest_runs` (`started_at`);
