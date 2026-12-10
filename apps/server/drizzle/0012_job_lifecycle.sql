-- Board gone streak for the board_gone safety net, and the posting retention setting.
ALTER TABLE `boards` ADD `gone_failures` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `boards` ADD `gone_since` text;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD `delete_closed_postings_after_days` integer DEFAULT 7 NOT NULL;
--> statement-breakpoint
-- Posting lifecycle columns, and applications.job_posting_id moves from CASCADE to RESTRICT.
-- Migrations run in one transaction with foreign_keys ON, so PRAGMA foreign_keys=OFF is a
-- no-op and dropping `applications` would cascade into its child tables. The whole family is
-- rebuilt instead: new tables reference new tables, old children drop before old parents, and
-- renaming each new table rewrites the references that point at it.
CREATE TABLE `job_postings_new` (
  `id` text PRIMARY KEY NOT NULL,
  `source` text NOT NULL,
  `board_id` text REFERENCES `boards`(`id`) ON DELETE SET NULL,
  `external_id` text NOT NULL,
  `company` text NOT NULL,
  `company_logo_url` text,
  `title` text NOT NULL,
  `location` text NOT NULL,
  `remote_policy` text NOT NULL,
  `salary_range` text,
  `url` text NOT NULL,
  `description` text NOT NULL,
  `filter_verdict` text NOT NULL,
  `filter_reason` text,
  `keyword_spans_json` text NOT NULL,
  `discovered_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  `closed_at` text,
  `closed_reason` text,
  CHECK ((`closed_at` IS NULL) = (`closed_reason` IS NULL))
);
--> statement-breakpoint
INSERT INTO `job_postings_new` (`id`, `source`, `board_id`, `external_id`, `company`, `company_logo_url`, `title`, `location`, `remote_policy`, `salary_range`, `url`, `description`, `filter_verdict`, `filter_reason`, `keyword_spans_json`, `discovered_at`, `last_seen_at`)
SELECT `id`, `source`, `board_id`, `external_id`, `company`, `company_logo_url`, `title`, `location`, `remote_policy`, `salary_range`, `url`, `description`, `filter_verdict`, `filter_reason`, `keyword_spans_json`, `discovered_at`, `discovered_at` FROM `job_postings`;
--> statement-breakpoint
CREATE TABLE `applications_new` (
  `id` text PRIMARY KEY NOT NULL,
  `job_posting_id` text NOT NULL,
  `status` text NOT NULL,
  `needs_input_reason` text,
  `submitted_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`job_posting_id`) REFERENCES `job_postings_new`(`id`) ON UPDATE NO ACTION ON DELETE RESTRICT
);
--> statement-breakpoint
INSERT INTO `applications_new` SELECT `id`, `job_posting_id`, `status`, `needs_input_reason`, `submitted_at`, `created_at`, `updated_at` FROM `applications`;
--> statement-breakpoint
CREATE TABLE `tailored_resumes_new` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `latex_source` text NOT NULL,
  `pdf_path` text,
  `diff_hunks_json` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`application_id`) REFERENCES `applications_new`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `tailored_resumes_new` SELECT `id`, `application_id`, `latex_source`, `pdf_path`, `diff_hunks_json`, `updated_at` FROM `tailored_resumes`;
--> statement-breakpoint
CREATE TABLE `application_answers_new` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `field_key` text NOT NULL,
  `question` text NOT NULL,
  `answer` text NOT NULL,
  `field_type` text NOT NULL,
  `required` integer DEFAULT 0 NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`application_id`) REFERENCES `applications_new`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `application_answers_new` SELECT `id`, `application_id`, `field_key`, `question`, `answer`, `field_type`, `required`, `updated_at` FROM `application_answers`;
--> statement-breakpoint
CREATE TABLE `trace_steps_new` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `stage` text NOT NULL,
  `status` text NOT NULL,
  `provider` text,
  `model` text,
  `duration_ms` integer NOT NULL,
  `retries` integer NOT NULL,
  `error` text,
  `started_at` text NOT NULL,
  `finished_at` text,
  FOREIGN KEY (`application_id`) REFERENCES `applications_new`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `trace_steps_new` SELECT `id`, `application_id`, `stage`, `status`, `provider`, `model`, `duration_ms`, `retries`, `error`, `started_at`, `finished_at` FROM `trace_steps`;
--> statement-breakpoint
CREATE TABLE `chat_messages_new` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `section` text NOT NULL,
  `role` text NOT NULL,
  `content` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`application_id`) REFERENCES `applications_new`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `chat_messages_new` SELECT `id`, `application_id`, `section`, `role`, `content`, `created_at` FROM `chat_messages`;
--> statement-breakpoint
CREATE TABLE `tailor_traces_new` (
  `application_id` text PRIMARY KEY NOT NULL,
  `run_id` text NOT NULL,
  `status` text NOT NULL,
  `snapshot_json` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`application_id`) REFERENCES `applications_new`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `tailor_traces_new` SELECT `application_id`, `run_id`, `status`, `snapshot_json`, `updated_at` FROM `tailor_traces`;
--> statement-breakpoint
DROP TABLE `tailor_traces`;
--> statement-breakpoint
DROP TABLE `chat_messages`;
--> statement-breakpoint
DROP TABLE `trace_steps`;
--> statement-breakpoint
DROP TABLE `application_answers`;
--> statement-breakpoint
DROP TABLE `tailored_resumes`;
--> statement-breakpoint
DROP TABLE `applications`;
--> statement-breakpoint
DROP TABLE `job_postings`;
--> statement-breakpoint
ALTER TABLE `job_postings_new` RENAME TO `job_postings`;
--> statement-breakpoint
ALTER TABLE `applications_new` RENAME TO `applications`;
--> statement-breakpoint
ALTER TABLE `tailored_resumes_new` RENAME TO `tailored_resumes`;
--> statement-breakpoint
ALTER TABLE `application_answers_new` RENAME TO `application_answers`;
--> statement-breakpoint
ALTER TABLE `trace_steps_new` RENAME TO `trace_steps`;
--> statement-breakpoint
ALTER TABLE `chat_messages_new` RENAME TO `chat_messages`;
--> statement-breakpoint
ALTER TABLE `tailor_traces_new` RENAME TO `tailor_traces`;
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_job_postings_source_external` ON `job_postings` (`source`, `external_id`);
--> statement-breakpoint
CREATE INDEX `idx_job_postings_board_closed` ON `job_postings` (`board_id`, `closed_at`);
--> statement-breakpoint
CREATE INDEX `idx_job_postings_closed_at` ON `job_postings` (`closed_at`);
--> statement-breakpoint
CREATE INDEX `idx_job_postings_verdict` ON `job_postings` (`filter_verdict`);
--> statement-breakpoint
CREATE INDEX `idx_applications_job_posting_id` ON `applications` (`job_posting_id`);
--> statement-breakpoint
CREATE INDEX `idx_applications_status` ON `applications` (`status`);
--> statement-breakpoint
CREATE INDEX `idx_applications_updated_at` ON `applications` (`updated_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `tailored_resumes_application_id_unique` ON `tailored_resumes` (`application_id`);
--> statement-breakpoint
CREATE INDEX `idx_application_answers_application_id` ON `application_answers` (`application_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_application_answers_app_field` ON `application_answers` (`application_id`, `field_key`);
--> statement-breakpoint
CREATE INDEX `idx_trace_steps_application_id` ON `trace_steps` (`application_id`);
--> statement-breakpoint
CREATE INDEX `idx_chat_messages_application_section` ON `chat_messages` (`application_id`, `section`);
