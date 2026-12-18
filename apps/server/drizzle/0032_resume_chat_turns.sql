CREATE TABLE resume_chat_turns (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  instruction TEXT NOT NULL,
  reply TEXT NOT NULL,
  changes_json TEXT NOT NULL,
  before_resume_json TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX resume_chat_turns_application ON resume_chat_turns(application_id,created_at);
