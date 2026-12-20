DROP INDEX IF EXISTS `idx_job_postings_board_open`;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_board_open`
  ON `job_postings` (`board_id`, `has_description`, `filter_verdict`, `discovered_at`, `external_id`, `missing_since`)
  WHERE `closed_at` IS NULL;
