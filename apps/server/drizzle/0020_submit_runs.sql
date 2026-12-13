-- One row per Submit Runner run. A run moves queued -> running -> submitting -> finished;
-- `submitting` starts at the submit click, so a restart never runs that run again.
CREATE TABLE `submit_runs` (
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
  CONSTRAINT "submit_runs_status" CHECK(`status` IN ('queued', 'running', 'submitting', 'finished')),
  CONSTRAINT "submit_runs_outcome" CHECK((`status` = 'finished') = (`outcome` IS NOT NULL) AND (`status` = 'finished') = (`finished_at` IS NOT NULL) AND (`status` = 'queued') = (`started_at` IS NULL))
);
--> statement-breakpoint
CREATE INDEX `idx_submit_runs_status_queued` ON `submit_runs` (`status`, `queued_at`);
--> statement-breakpoint
CREATE INDEX `idx_submit_runs_application` ON `submit_runs` (`application_id`, `queued_at`);
--> statement-breakpoint
-- At most one unfinished run per application, so queueing twice changes nothing.
CREATE UNIQUE INDEX `idx_submit_runs_active` ON `submit_runs` (`application_id`) WHERE `status` != 'finished';
