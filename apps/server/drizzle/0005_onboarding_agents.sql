CREATE TABLE IF NOT EXISTS `onboarding_resume_sources` (
	`id` integer PRIMARY KEY NOT NULL,
	`resume_hash` text NOT NULL,
	`title` text NOT NULL,
	`raw_text` text NOT NULL,
	`links_json` text DEFAULT '[]' NOT NULL,
	`stored_path` text,
	`converted_pdf_path` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `onboarding_agent_runs` (
	`kind` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`status` text NOT NULL,
	`resume_hash` text,
	`snapshot_json` text NOT NULL,
	`updated_at` text NOT NULL
);
