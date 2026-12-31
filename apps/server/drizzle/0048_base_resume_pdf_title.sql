UPDATE `knowledge_docs`
SET `title` = substr(`title`, 1, length(`title`) - 5) || '.pdf'
WHERE `kind` = 'base_resume' AND lower(`title`) LIKE '%.json';
