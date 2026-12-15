ALTER TABLE `job_postings` ADD COLUMN `baselined` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_findings` ON `job_postings` (`filter_verdict`, `closed_at`, `dismissed_at`, `baselined`);
