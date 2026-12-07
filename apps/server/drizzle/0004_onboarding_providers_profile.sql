CREATE TABLE IF NOT EXISTS `provider_preferences` (
	`provider` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`favorite_models_json` text DEFAULT '[]' NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `candidate_profiles` ADD `details_json` text DEFAULT '{}' NOT NULL;
