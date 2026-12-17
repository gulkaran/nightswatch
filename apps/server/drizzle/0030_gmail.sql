CREATE TABLE gmail_sync (
  account TEXT PRIMARY KEY NOT NULL,
  uid_validity INTEGER NOT NULL,
  last_uid INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE gmail_messages (
  id TEXT PRIMARY KEY NOT NULL,
  account TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  sender TEXT NOT NULL,
  subject TEXT NOT NULL,
  snippet TEXT NOT NULL,
  UNIQUE(account, message_id)
);
--> statement-breakpoint
CREATE TABLE gmail_events (
  id INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES gmail_messages(id) ON DELETE CASCADE,
  application_id TEXT REFERENCES applications(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  decision TEXT NOT NULL,
  prior_status TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX gmail_events_message ON gmail_events(message_id, id);
