ALTER TABLE `application_fields` RENAME TO `old_application_fields`;
--> statement-breakpoint
CREATE TABLE `application_fields` (
  `application_id` text NOT NULL,
  `field_key` text NOT NULL,
  `position` integer NOT NULL,
  `label` text NOT NULL,
  `kind` text NOT NULL,
  `required` integer NOT NULL,
  `options_json` text,
  `schema_source` text NOT NULL,
  `value_json` text,
  `origin` text,
  `status` text NOT NULL,
  `submitted_value_json` text,
  `updated_at` text NOT NULL,
  PRIMARY KEY (`application_id`, `field_key`),
  FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE,
  CONSTRAINT "application_fields_options" CHECK((`kind` IN ('single_choice', 'multi_choice')) = (`options_json` IS NOT NULL)),
  CONSTRAINT "application_fields_answer" CHECK((`status` = 'unresolved' AND `origin` IS NULL AND `value_json` IS NULL) OR (`status` = 'ready' AND `origin` IS NOT NULL AND (`required` = 0 OR `value_json` IS NOT NULL)))
);
--> statement-breakpoint
INSERT INTO `application_fields`
SELECT `application_id`, `field_key`, `position`, `label`, `kind`, `required`, `options_json`, `schema_source`,
       `value_json`, `origin`, CASE WHEN `status` = 'needs_review' THEN 'ready' ELSE `status` END,
       `submitted_value_json`, `updated_at`
FROM `old_application_fields`;
--> statement-breakpoint
DROP TABLE `old_application_fields`;
--> statement-breakpoint
ALTER TABLE `chat_messages` ADD COLUMN `field_key` text;
--> statement-breakpoint
DROP INDEX `idx_chat_messages_application_section`;
--> statement-breakpoint
CREATE INDEX `idx_chat_messages_application_section_field` ON `chat_messages` (`application_id`, `section`, `field_key`);
