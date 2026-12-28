CREATE TABLE `prep_pages` (
  `id` text PRIMARY KEY NOT NULL,
  `parent_id` text REFERENCES `prep_pages`(`id`) ON DELETE CASCADE,
  `track` text NOT NULL,
  `is_root` integer NOT NULL DEFAULT 0,
  `title` text NOT NULL,
  `icon` text,
  `doc_json` text NOT NULL,
  `search_text` text NOT NULL DEFAULT '',
  `status` text,
  `patterns_json` text NOT NULL DEFAULT '[]',
  `companies_json` text NOT NULL DEFAULT '[]',
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  CHECK (`track` IN ('dsa', 'system_design')),
  CHECK (`is_root` IN (0, 1)),
  CHECK (`status` IS NULL OR `status` IN ('todo', 'in_progress', 'solved', 'revisit'))
);
--> statement-breakpoint
CREATE INDEX `idx_prep_pages_parent` ON `prep_pages` (`parent_id`, `updated_at`);
--> statement-breakpoint
CREATE INDEX `idx_prep_pages_track_updated` ON `prep_pages` (`track`, `is_root`, `updated_at`);
--> statement-breakpoint
CREATE TABLE `prep_dsa_meta` (
  `page_id` text PRIMARY KEY NOT NULL REFERENCES `prep_pages`(`id`) ON DELETE CASCADE,
  `source` text NOT NULL,
  `external_slug` text,
  `leetcode_number` integer,
  `difficulty` text,
  `url` text,
  `lists_json` text NOT NULL DEFAULT '[]',
  `time_complexity` text,
  `space_complexity` text,
  `language` text,
  `problem_html` text,
  `solution_code` text,
  `video_url` text,
  CHECK (`source` IN ('leetcode', 'neetcode', 'custom')),
  CHECK (`difficulty` IS NULL OR `difficulty` IN ('easy', 'medium', 'hard'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_prep_dsa_meta_slug`
  ON `prep_dsa_meta` (`external_slug`)
  WHERE `external_slug` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE `prep_diagrams` (
  `id` text PRIMARY KEY NOT NULL,
  `page_id` text NOT NULL REFERENCES `prep_pages`(`id`) ON DELETE CASCADE,
  `title` text NOT NULL DEFAULT 'System Diagram',
  `scene_json` text NOT NULL,
  `svg_preview` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_prep_diagrams_page` ON `prep_diagrams` (`page_id`, `updated_at`);
--> statement-breakpoint
CREATE VIRTUAL TABLE `prep_pages_fts` USING fts5(
  `page_id` UNINDEXED,
  `title`,
  `search_text`,
  `patterns_json`,
  `companies_json`
);
--> statement-breakpoint
CREATE TRIGGER `prep_pages_fts_ai` AFTER INSERT ON `prep_pages` BEGIN
  INSERT INTO `prep_pages_fts` (`page_id`, `title`, `search_text`, `patterns_json`, `companies_json`)
  VALUES (new.`id`, new.`title`, new.`search_text`, new.`patterns_json`, new.`companies_json`);
END;
--> statement-breakpoint
CREATE TRIGGER `prep_pages_fts_au` AFTER UPDATE OF `title`, `search_text`, `patterns_json`, `companies_json` ON `prep_pages` BEGIN
  DELETE FROM `prep_pages_fts` WHERE `page_id` = old.`id`;
  INSERT INTO `prep_pages_fts` (`page_id`, `title`, `search_text`, `patterns_json`, `companies_json`)
  VALUES (new.`id`, new.`title`, new.`search_text`, new.`patterns_json`, new.`companies_json`);
END;
--> statement-breakpoint
CREATE TRIGGER `prep_pages_fts_ad` AFTER DELETE ON `prep_pages` BEGIN
  DELETE FROM `prep_pages_fts` WHERE `page_id` = old.`id`;
END;
