ALTER TABLE `runtime_state` ADD COLUMN `first_sync_completed` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `candidate_profiles` ADD COLUMN `discovery_rules_json` text DEFAULT '{}' NOT NULL;
