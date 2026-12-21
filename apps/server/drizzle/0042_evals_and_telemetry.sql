ALTER TABLE `tailored_resumes` ADD COLUMN `provider` text;
--> statement-breakpoint
ALTER TABLE `tailored_resumes` ADD COLUMN `model` text;
--> statement-breakpoint
ALTER TABLE `tailored_resumes` ADD COLUMN `thinking_level` text;
--> statement-breakpoint
ALTER TABLE `tailored_resumes` ADD COLUMN `prompt_hash` text;
--> statement-breakpoint
ALTER TABLE `application_fields` ADD COLUMN `draft_provider` text;
--> statement-breakpoint
ALTER TABLE `application_fields` ADD COLUMN `draft_model` text;
--> statement-breakpoint
ALTER TABLE `application_fields` ADD COLUMN `draft_thinking_level` text;
--> statement-breakpoint
ALTER TABLE `application_fields` ADD COLUMN `draft_prompt_hash` text;
--> statement-breakpoint
ALTER TABLE `application_fields` ADD COLUMN `initial_ai_value_json` text;
--> statement-breakpoint
CREATE TABLE `eval_datasets` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`stage` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_eval_datasets_code` ON `eval_datasets` (`code`);
--> statement-breakpoint
CREATE INDEX `idx_eval_datasets_stage` ON `eval_datasets` (`stage`, `updated_at`);
--> statement-breakpoint
CREATE TABLE `eval_dataset_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`dataset_id` text NOT NULL,
	`position` integer NOT NULL,
	`label` text NOT NULL,
	`company` text DEFAULT '' NOT NULL,
	`role_title` text DEFAULT '' NOT NULL,
	`application_id` text,
	`fixture_json` text NOT NULL,
	`has_trap` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`dataset_id`) REFERENCES `eval_datasets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_eval_dataset_cases_dataset_pos` ON `eval_dataset_cases` (`dataset_id`, `position`);
--> statement-breakpoint
CREATE TABLE `eval_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`run_code` text NOT NULL,
	`dataset_id` text NOT NULL,
	`dataset_version` integer NOT NULL,
	`stage` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`thinking_level` text NOT NULL,
	`prompt_hash` text NOT NULL,
	`prompt_label` text NOT NULL,
	`prompt_text` text NOT NULL,
	`overall_score` real,
	`grade` text,
	`task_success` real,
	`compliance` real,
	`efficiency` real,
	`passed_count` integer DEFAULT 0 NOT NULL,
	`total_cases` integer DEFAULT 0 NOT NULL,
	`violations_count` integer DEFAULT 0 NOT NULL,
	`regressions_count` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`cached_input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cost_usd` real,
	`started_at` text NOT NULL,
	`finished_at` text,
	`error` text,
	FOREIGN KEY (`dataset_id`) REFERENCES `eval_datasets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_eval_runs_code` ON `eval_runs` (`run_code`);
--> statement-breakpoint
CREATE INDEX `idx_eval_runs_dataset_started` ON `eval_runs` (`dataset_id`, `started_at`);
--> statement-breakpoint
CREATE INDEX `idx_eval_runs_stage_started` ON `eval_runs` (`stage`, `started_at`);
--> statement-breakpoint
CREATE TABLE `eval_run_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`case_id` text NOT NULL,
	`case_label` text NOT NULL,
	`status` text NOT NULL,
	`passed` integer DEFAULT 0 NOT NULL,
	`regressed` integer DEFAULT 0 NOT NULL,
	`score_json` text,
	`output_json` text,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`cached_input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cost_usd` real,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`error` text,
	FOREIGN KEY (`run_id`) REFERENCES `eval_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`case_id`) REFERENCES `eval_dataset_cases`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_eval_run_cases_run` ON `eval_run_cases` (`run_id`);
--> statement-breakpoint
CREATE TABLE `eval_comparisons` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`stage` text NOT NULL,
	`status` text NOT NULL,
	`target_label` text NOT NULL,
	`application_id` text,
	`dataset_case_id` text,
	`blind_mode` integer DEFAULT 1 NOT NULL,
	`revealed` integer DEFAULT 0 NOT NULL,
	`winner_entry_id` text,
	`notes` text,
	`applied_at` text,
	`created_at` text NOT NULL,
	`finished_at` text,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`dataset_case_id`) REFERENCES `eval_dataset_cases`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_eval_comparisons_code` ON `eval_comparisons` (`code`);
--> statement-breakpoint
CREATE INDEX `idx_eval_comparisons_stage_created` ON `eval_comparisons` (`stage`, `created_at`);
--> statement-breakpoint
CREATE TABLE `eval_comparison_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`comparison_id` text NOT NULL,
	`position` integer NOT NULL,
	`blind_label` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`thinking_level` text NOT NULL,
	`prompt_hash` text NOT NULL,
	`prompt_label` text NOT NULL,
	`prompt_text` text NOT NULL,
	`score_json` text,
	`output_json` text,
	`pdf_path` text,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`cached_input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cost_usd` real,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`error` text,
	FOREIGN KEY (`comparison_id`) REFERENCES `eval_comparisons`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_eval_comparison_entries_comp_pos` ON `eval_comparison_entries` (`comparison_id`, `position`);
