DROP TABLE IF EXISTS `company_logos`;
--> statement-breakpoint
CREATE TABLE `company_logos` (
	`domain` text NOT NULL,
	`theme` text NOT NULL,
	`provider` text,
	`content_type` text,
	`bytes` blob,
	`fetched_at` text NOT NULL,
	PRIMARY KEY (`domain`, `theme`),
	CHECK (`theme` IN ('light', 'dark')),
	CHECK ((`provider` IS NULL) = (`bytes` IS NULL) AND (`content_type` IS NULL) = (`bytes` IS NULL))
);
--> statement-breakpoint
CREATE INDEX `idx_job_postings_company_logo_url`
	ON `job_postings` (`company`, `url`, `company_logo_url`)
	WHERE `company_logo_url` IS NOT NULL;
