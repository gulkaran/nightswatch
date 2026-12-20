DELETE FROM `job_posting_descriptions`
WHERE `posting_id` IN (
  SELECT `jp`.`id`
  FROM `job_postings` AS `jp`
  WHERE `jp`.`baselined` = 1
    AND `jp`.`filter_verdict` = 'skipped'
    AND (`jp`.`filter_reason` IS NULL OR NOT (`jp`.`filter_reason` GLOB 'Requires *'))
    AND NOT EXISTS (
      SELECT 1 FROM `applications` AS `a` WHERE `a`.`job_posting_id` = `jp`.`id`
    )
);
--> statement-breakpoint
UPDATE `job_postings`
SET
  `has_description` = 0,
  `filter_reason` = NULL
WHERE `baselined` = 1
  AND `filter_verdict` = 'skipped'
  AND (`filter_reason` IS NULL OR NOT (`filter_reason` GLOB 'Requires *'))
  AND (`has_description` = 1 OR `filter_reason` IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM `applications` AS `a` WHERE `a`.`job_posting_id` = `job_postings`.`id`
  );
