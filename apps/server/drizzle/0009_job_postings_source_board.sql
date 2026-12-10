ALTER TABLE `job_postings` RENAME COLUMN `ats` TO `source`;
--> statement-breakpoint
DROP INDEX `idx_job_postings_ats_external`;
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_job_postings_source_external` ON `job_postings` (`source`, `external_id`);
--> statement-breakpoint
ALTER TABLE `job_postings` ADD `board_id` text REFERENCES `boards`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_board_id` ON `job_postings` (`board_id`);
