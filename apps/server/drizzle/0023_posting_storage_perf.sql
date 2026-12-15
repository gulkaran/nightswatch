DROP TRIGGER IF EXISTS `job_postings_fts_ai`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `job_postings_fts_au`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `job_postings_fts_ad`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_job_postings_verdict`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_job_postings_board_closed`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_job_postings_closed_at`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_job_postings_findings`;
--> statement-breakpoint
CREATE TABLE `job_posting_descriptions` (
  `posting_id` text PRIMARY KEY NOT NULL REFERENCES `job_postings`(`id`) ON DELETE CASCADE,
  `description_zstd` blob NOT NULL
);
--> statement-breakpoint
INSERT INTO `job_posting_descriptions` (`posting_id`, `description_zstd`)
SELECT `id`, zstd_compress(`description`)
FROM `job_postings`
WHERE `description` != '';
--> statement-breakpoint
DELETE FROM `job_postings_fts`;
--> statement-breakpoint
INSERT INTO `job_postings_fts` (`posting_id`, `title`, `description`)
SELECT `id`, `title`, `description`
FROM `job_postings`
WHERE `filter_verdict` = 'passed'
  AND (
    `baselined` = 0
    OR EXISTS (SELECT 1 FROM `applications` WHERE `applications`.`job_posting_id` = `job_postings`.`id`)
  );
--> statement-breakpoint
ALTER TABLE `job_postings` DROP COLUMN `description`;
--> statement-breakpoint
ALTER TABLE `job_postings` DROP COLUMN `last_seen_at`;
--> statement-breakpoint
ALTER TABLE `job_postings` ADD `has_description` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `job_postings`
SET `has_description` = 1
WHERE EXISTS (
  SELECT 1 FROM `job_posting_descriptions`
  WHERE `job_posting_descriptions`.`posting_id` = `job_postings`.`id`
);
--> statement-breakpoint
ALTER TABLE `job_postings` ADD `missing_since` text;
--> statement-breakpoint
CREATE TRIGGER `job_postings_fts_ad` AFTER DELETE ON `job_postings` BEGIN
  DELETE FROM `job_postings_fts` WHERE `posting_id` = old.`id`;
END;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_seen`
  ON `job_postings` (`source`, `has_description`, `discovered_at`, `external_id`)
  WHERE `closed_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_board_open`
  ON `job_postings` (`board_id`, `external_id`, `missing_since`)
  WHERE `closed_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_closed_at`
  ON `job_postings` (`closed_at`)
  WHERE `closed_at` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_source_closed`
  ON `job_postings` (`source`, `external_id`)
  WHERE `closed_at` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_passed`
  ON `job_postings` (`baselined`, `closed_at`, `dismissed_at`, `discovered_at`)
  WHERE `filter_verdict` = 'passed';
--> statement-breakpoint
CREATE INDEX `idx_job_postings_company_open`
  ON `job_postings` (`company`)
  WHERE `closed_at` IS NULL AND `dismissed_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_missing_published`
  ON `job_postings` (`source`, `external_id`, `id`)
  WHERE `published_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_unlinked`
  ON `job_postings` (`source`, `external_id`)
  WHERE `board_id` IS NULL;
--> statement-breakpoint
CREATE INDEX `idx_job_postings_open_unbaselined`
  ON `job_postings` (`id`)
  WHERE `closed_at` IS NULL AND `baselined` = 0;
