-- The one pairing code Settings last showed. A new code replaces it; pairing consumes it.
CREATE TABLE `extension_pairing_codes` (
  `id` integer PRIMARY KEY NOT NULL,
  `code_hash` text NOT NULL,
  `expires_at` text NOT NULL,
  `created_at` text NOT NULL,
  CONSTRAINT "extension_pairing_codes_single" CHECK(`id` = 1)
);
--> statement-breakpoint
-- One row per paired browser. Only the SHA-256 of its token is stored; revoking deletes the row.
CREATE TABLE `extension_tokens` (
  `id` text PRIMARY KEY NOT NULL,
  `token_hash` text NOT NULL,
  `device_name` text NOT NULL,
  `paired_at` text NOT NULL,
  `last_used_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_extension_tokens_token_hash` ON `extension_tokens` (`token_hash`);
