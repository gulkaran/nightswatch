DROP TABLE `application_answers`;
--> statement-breakpoint
CREATE TABLE `application_fields` (
  `application_id` text NOT NULL,
  `field_key` text NOT NULL,
  `position` integer NOT NULL,
  `label` text NOT NULL,
  `kind` text NOT NULL,
  `required` integer NOT NULL,
  `options_json` text,
  `schema_source` text NOT NULL,
  `value_json` text,
  `origin` text,
  `status` text NOT NULL,
  `submitted_value_json` text,
  `updated_at` text NOT NULL,
  PRIMARY KEY (`application_id`, `field_key`),
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE,
  CONSTRAINT "application_fields_options" CHECK((`kind` IN ('single_choice', 'multi_choice')) = (`options_json` IS NOT NULL)),
  CONSTRAINT "application_fields_answer" CHECK((`status` = 'unresolved') = (`origin` IS NULL) AND (`status` != 'unresolved' OR `value_json` IS NULL) AND (`status` != 'needs_review' OR `value_json` IS NOT NULL) AND (`status` != 'ready' OR `required` = 0 OR `value_json` IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `prepare_jobs` (
  `application_id` text PRIMARY KEY NOT NULL,
  `status` text NOT NULL,
  `error` text,
  `attempts` integer DEFAULT 0 NOT NULL,
  `queued_at` text NOT NULL,
  `started_at` text,
  `finished_at` text,
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_prepare_jobs_status_queued` ON `prepare_jobs` (`status`, `queued_at`);
--> statement-breakpoint
UPDATE `applications` SET `needs_input_reason` = 'review_before_submit' WHERE `needs_input_reason` = 'approval_required';
--> statement-breakpoint
UPDATE `applications` SET `needs_input_reason` = 'unresolved_fields' WHERE `needs_input_reason` = 'blocker_missing_info';
--> statement-breakpoint
UPDATE `trace_steps` SET `stage` = 'draft_answers' WHERE `stage` = 'autofill';
--> statement-breakpoint
UPDATE `stage_model_routes` SET `stage` = 'draft_answers' WHERE `stage` = 'autofill';
--> statement-breakpoint
UPDATE `stage_prompts` SET `stage` = 'draft_answers' WHERE `stage` = 'autofill';
