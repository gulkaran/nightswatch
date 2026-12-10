CREATE TABLE `boards` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`board_token` text NOT NULL COLLATE NOCASE,
	`company` text NOT NULL,
	`company_logo_url` text,
	`status` text DEFAULT 'active' NOT NULL,
	`discovery_source` text NOT NULL,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`cooldown_until` text,
	`last_polled_at` text,
	`last_success_at` text,
	`last_yield_at` text,
	`last_posting_count` integer,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_boards_source_token` ON `boards` (`source`, `board_token`);
--> statement-breakpoint
CREATE INDEX `idx_boards_status_cooldown` ON `boards` (`status`, `cooldown_until`);
