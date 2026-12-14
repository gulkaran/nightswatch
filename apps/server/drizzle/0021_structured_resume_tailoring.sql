ALTER TABLE `tailored_resumes` ADD COLUMN `resume_json` text;
--> statement-breakpoint
ALTER TABLE `tailored_resumes` ADD COLUMN `base_resume_json` text;
--> statement-breakpoint
CREATE TABLE `candidate_evidence_bank` (
	`id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
	`bank_json` text NOT NULL,
	`source_hash` text NOT NULL,
	`updated_at` text NOT NULL
);
