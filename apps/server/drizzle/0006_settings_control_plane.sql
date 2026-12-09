CREATE TABLE IF NOT EXISTS `app_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`language` text DEFAULT 'en-US' NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`font` text DEFAULT 'sf-pro' NOT NULL,
	`polling_interval_minutes` integer DEFAULT 15 NOT NULL,
	`daily_submission_cap` integer,
	`notifications_linq_needs_input` integer DEFAULT 1 NOT NULL,
	`schedules_enabled` integer DEFAULT 0 NOT NULL,
	`schedules_json` text DEFAULT '[]' NOT NULL,
	`connections_json` text DEFAULT '{}' NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `stage_model_routes` (
	`stage` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`thinking_level` text DEFAULT 'medium' NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `stage_prompts` (
	`stage` text PRIMARY KEY NOT NULL,
	`prompt` text NOT NULL,
	`updated_at` text NOT NULL
);
