CREATE TABLE `connection_secrets` (
	`id` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
-- A row with null bytes remembers that every logo provider missed.
CREATE TABLE `company_logos` (
	`domain` text PRIMARY KEY NOT NULL,
	`provider` text,
	`content_type` text,
	`bytes` blob,
	`fetched_at` text NOT NULL,
	CHECK ((`provider` IS NULL) = (`bytes` IS NULL) AND (`content_type` IS NULL) = (`bytes` IS NULL))
);
