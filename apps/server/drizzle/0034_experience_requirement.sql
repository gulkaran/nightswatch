ALTER TABLE job_postings ADD COLUMN required_experience_years REAL;
--> statement-breakpoint
ALTER TABLE job_postings ADD COLUMN required_experience_evidence TEXT;
--> statement-breakpoint
ALTER TABLE job_postings ADD COLUMN experience_parser_version TEXT;
--> statement-breakpoint
CREATE INDEX idx_job_postings_experience_pending ON job_postings (experience_parser_version)
WHERE closed_at IS NULL AND (filter_verdict = 'passed' OR filter_reason GLOB 'Requires *');
--> statement-breakpoint
UPDATE candidate_profiles SET
  discovery_rules_json = json_set(
    discovery_rules_json,
    '$.maxRequiredExperienceYears',
    (
      SELECT CASE WHEN ceiling >= 15 THEN NULL ELSE ceiling END
      FROM (
        SELECT CAST(max(years + 2, years * 1.5) AS INTEGER) AS ceiling
        FROM (SELECT coalesce(json_extract(details_json, '$.yearsExperience'), 0) AS years)
      )
    )
  ),
  details_json = json_remove(details_json, '$.experienceMinYears', '$.experienceMaxYears');
