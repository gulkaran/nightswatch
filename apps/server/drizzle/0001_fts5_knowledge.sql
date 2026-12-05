CREATE VIRTUAL TABLE IF NOT EXISTS `knowledge_docs_fts` USING fts5(
  title,
  content,
  content='knowledge_docs',
  content_rowid='rowid'
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `knowledge_docs_ai` AFTER INSERT ON `knowledge_docs` BEGIN
  INSERT INTO `knowledge_docs_fts`(`rowid`, `title`, `content`)
  VALUES (new.`rowid`, new.`title`, new.`content`);
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `knowledge_docs_ad` AFTER DELETE ON `knowledge_docs` BEGIN
  INSERT INTO `knowledge_docs_fts`(`knowledge_docs_fts`, `rowid`, `title`, `content`)
  VALUES ('delete', old.`rowid`, old.`title`, old.`content`);
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `knowledge_docs_au` AFTER UPDATE ON `knowledge_docs` BEGIN
  INSERT INTO `knowledge_docs_fts`(`knowledge_docs_fts`, `rowid`, `title`, `content`)
  VALUES ('delete', old.`rowid`, old.`title`, old.`content`);
  INSERT INTO `knowledge_docs_fts`(`rowid`, `title`, `content`)
  VALUES (new.`rowid`, new.`title`, new.`content`);
END;
--> statement-breakpoint
INSERT INTO `knowledge_docs_fts`(`knowledge_docs_fts`) VALUES ('rebuild');
