-- Deterministic matching replaces the LLM Rank, so its table and stage rows go.
DROP TABLE `posting_ranks`;
--> statement-breakpoint
DELETE FROM `stage_model_routes` WHERE `stage` = 'rank_findings';
--> statement-breakpoint
DELETE FROM `stage_prompts` WHERE `stage` = 'rank_findings';
--> statement-breakpoint
-- When the ATS says the posting went live. Null until a poll reports it.
ALTER TABLE `job_postings` ADD `published_at` text;
--> statement-breakpoint
-- Canonical Freehire skill slugs for a passed posting, and the tagger version that wrote them.
-- Both stay null for skipped postings. A version other than the server's means tag again.
ALTER TABLE `job_postings` ADD `skill_tags_json` text;
--> statement-breakpoint
ALTER TABLE `job_postings` ADD `skill_tags_version` text;
--> statement-breakpoint
-- BM25 index over passed postings only. It keys on the posting id rather than the implicit
-- rowid, which VACUUM may renumber on a table with a text primary key.
CREATE VIRTUAL TABLE `job_postings_fts` USING fts5(
  posting_id UNINDEXED,
  title,
  description
);
--> statement-breakpoint
CREATE TRIGGER `job_postings_fts_ai` AFTER INSERT ON `job_postings`
WHEN new.`filter_verdict` = 'passed' BEGIN
  INSERT INTO `job_postings_fts`(`posting_id`, `title`, `description`)
  VALUES (new.`id`, new.`title`, new.`description`);
END;
--> statement-breakpoint
CREATE TRIGGER `job_postings_fts_ad` AFTER DELETE ON `job_postings`
WHEN old.`filter_verdict` = 'passed' BEGIN
  DELETE FROM `job_postings_fts` WHERE `posting_id` = old.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `job_postings_fts_au` AFTER UPDATE OF `title`, `description`, `filter_verdict`
ON `job_postings` BEGIN
  DELETE FROM `job_postings_fts` WHERE `posting_id` = old.`id`;
  INSERT INTO `job_postings_fts`(`posting_id`, `title`, `description`)
  SELECT new.`id`, new.`title`, new.`description` WHERE new.`filter_verdict` = 'passed';
END;
--> statement-breakpoint
INSERT INTO `job_postings_fts`(`posting_id`, `title`, `description`)
SELECT `id`, `title`, `description` FROM `job_postings` WHERE `filter_verdict` = 'passed';
