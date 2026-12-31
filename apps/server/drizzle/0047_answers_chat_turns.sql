CREATE TABLE `answers_chat_turns` (
  `id` text PRIMARY KEY NOT NULL,
  `application_id` text NOT NULL REFERENCES `applications`(`id`) ON DELETE CASCADE,
  `instruction` text NOT NULL,
  `target_field_key` text,
  `attachments_json` text NOT NULL DEFAULT '[]',
  `reply` text NOT NULL,
  `changes_json` text NOT NULL,
  `provider` text NOT NULL,
  `model` text,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `answers_chat_turns_application` ON `answers_chat_turns` (`application_id`, `created_at`);
