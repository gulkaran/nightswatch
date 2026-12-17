ALTER TABLE applications ADD COLUMN confirmation_url TEXT;
--> statement-breakpoint
CREATE INDEX idx_applications_confirmation_url ON applications (confirmation_url);
