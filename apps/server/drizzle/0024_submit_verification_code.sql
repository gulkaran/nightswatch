-- Allow `awaiting_verification_code` in submit_runs.status while preserving existing rows and indexes.
CREATE TABLE `submit_runs_new` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL,
  `trigger` text NOT NULL,
  `status` text NOT NULL,
  `outcome` text,
  `detail` text,
  `final_url` text,
  `fill_report_json` text,
  `screenshot_path` text,
  `queued_at` text NOT NULL,
  `started_at` text,
  `finished_at` text,
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE cascade,
  CONSTRAINT "submit_runs_trigger" CHECK(`trigger` IN ('auto', 'user')),
  CONSTRAINT "submit_runs_status" CHECK(`status` IN ('queued', 'running', 'submitting', 'awaiting_verification_code', 'finished')),
  CONSTRAINT "submit_runs_outcome" CHECK((`status` = 'finished') = (`outcome` IS NOT NULL) AND (`status` = 'finished') = (`finished_at` IS NOT NULL) AND (`status` = 'queued') = (`started_at` IS NULL))
);
--> statement-breakpoint
INSERT INTO `submit_runs_new` (`id`, `application_id`, `trigger`, `status`, `outcome`, `detail`, `final_url`, `fill_report_json`, `screenshot_path`, `queued_at`, `started_at`, `finished_at`)
SELECT `id`, `application_id`, `trigger`, `status`, `outcome`, `detail`, `final_url`, `fill_report_json`, `screenshot_path`, `queued_at`, `started_at`, `finished_at`
FROM `submit_runs`;
--> statement-breakpoint
DROP TABLE `submit_runs`;
--> statement-breakpoint
ALTER TABLE `submit_runs_new` RENAME TO `submit_runs`;
--> statement-breakpoint
CREATE INDEX `idx_submit_runs_status_queued` ON `submit_runs` (`status`, `queued_at`);
--> statement-breakpoint
CREATE INDEX `idx_submit_runs_application` ON `submit_runs` (`application_id`, `queued_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_submit_runs_active` ON `submit_runs` (`application_id`) WHERE `status` != 'finished';
