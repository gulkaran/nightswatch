ALTER TABLE `boards` ADD COLUMN `etag` text;
--> statement-breakpoint
ALTER TABLE `boards` ADD COLUMN `last_modified` text;
--> statement-breakpoint
ALTER TABLE `boards` ADD COLUMN `last_reconciled_at` text;
--> statement-breakpoint
ALTER TABLE `boards` ADD COLUMN `poll_ring` integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE `boards` ADD COLUMN `pinned` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX `idx_boards_due_order` ON `boards` (`status`, `source`, `poll_ring`, `last_polled_at`);
