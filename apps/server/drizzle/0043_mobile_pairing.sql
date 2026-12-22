CREATE TABLE `mobile_pairing_codes` (
  `id` integer PRIMARY KEY NOT NULL,
  `code_hash` text NOT NULL,
  `expires_at` text NOT NULL,
  `created_at` text NOT NULL,
  CONSTRAINT "mobile_pairing_codes_single" CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `mobile_tokens` (
  `id` text PRIMARY KEY NOT NULL,
  `token_hash` text NOT NULL,
  `device_name` text NOT NULL,
  `platform` text NOT NULL DEFAULT 'ios',
  `paired_at` text NOT NULL,
  `last_used_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_mobile_tokens_token_hash` ON `mobile_tokens` (`token_hash`);
