-- Rank results per posting, written by a company's Rank run and deleted with the posting.
CREATE TABLE `posting_ranks` (
  `job_posting_id` text PRIMARY KEY NOT NULL REFERENCES `job_postings`(`id`) ON DELETE CASCADE,
  `position` integer NOT NULL,
  `rationale` text NOT NULL,
  `ranked_at` text NOT NULL,
  CONSTRAINT "posting_ranks_position" CHECK("position" >= 1)
);
