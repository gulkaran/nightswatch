ALTER TABLE `app_settings` ADD COLUMN `auto_prepare` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `app_settings` ADD COLUMN `auto_submit` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `runtime_state` DROP COLUMN `operating_mode`;
