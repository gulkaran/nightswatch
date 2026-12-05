CREATE TABLE IF NOT EXISTS `runtime_state` (
  `id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
  `onboarded` integer DEFAULT 0 NOT NULL,
  `operating_mode` text NOT NULL,
  `daemon_state` text NOT NULL,
  `last_visited_at` text,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `candidate_profiles` (
  `id` text PRIMARY KEY NOT NULL,
  `full_name` text NOT NULL,
  `email` text NOT NULL,
  `location` text NOT NULL,
  `summary` text NOT NULL,
  `work_authorization` text NOT NULL,
  `target_roles_json` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `knowledge_docs` (
  `id` text PRIMARY KEY NOT NULL,
  `kind` text NOT NULL,
  `title` text NOT NULL,
  `content` text NOT NULL,
  `source_url` text,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_knowledge_docs_kind` ON `knowledge_docs` (`kind`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `job_postings` (
  `id` text PRIMARY KEY NOT NULL,
  `ats` text NOT NULL,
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
  `discovered_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_job_postings_ats_external` ON `job_postings` (`ats`, `external_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_job_postings_verdict` ON `job_postings` (`filter_verdict`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `applications` (
  `id` text PRIMARY KEY NOT NULL,
  `job_posting_id` text NOT NULL,
  `status` text NOT NULL,
  `needs_input_reason` text,
  `submitted_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`job_posting_id`) REFERENCES `job_postings`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_applications_job_posting_id` ON `applications` (`job_posting_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_applications_status` ON `applications` (`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_applications_updated_at` ON `applications` (`updated_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `tailored_resumes` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `latex_source` text NOT NULL,
  `pdf_path` text,
  `diff_hunks_json` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `tailored_resumes_application_id_unique` ON `tailored_resumes` (`application_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `application_answers` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `field_key` text NOT NULL,
  `question` text NOT NULL,
  `answer` text NOT NULL,
  `field_type` text NOT NULL,
  `required` integer DEFAULT 0 NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_application_answers_application_id` ON `application_answers` (`application_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_application_answers_app_field` ON `application_answers` (`application_id`, `field_key`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `trace_steps` (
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
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_trace_steps_application_id` ON `trace_steps` (`application_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `chat_messages` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `section` text NOT NULL,
  `role` text NOT NULL,
  `content` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_chat_messages_application_section` ON `chat_messages` (`application_id`, `section`);
