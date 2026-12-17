ALTER TABLE app_settings DROP COLUMN notifications_linq_needs_input;
--> statement-breakpoint
ALTER TABLE app_settings ADD COLUMN notifications_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
UPDATE app_settings SET connections_json = json_remove(connections_json, '$.linq');
--> statement-breakpoint
CREATE TABLE notifications (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  application_id TEXT REFERENCES applications(id) ON DELETE SET NULL,
  metadata_json TEXT NOT NULL,
  channel TEXT NOT NULL,
  paired_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','sent','skipped','failed')),
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
--> statement-breakpoint
CREATE INDEX notification_queue ON notifications(status,created_at);
--> statement-breakpoint
CREATE TABLE assistant_messages (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('linq','in_app')),
  chat_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  external_id TEXT UNIQUE,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX assistant_history ON assistant_messages(channel,chat_id,id);
--> statement-breakpoint
CREATE TABLE linq_pairing_codes (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hash TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
-- Capture every transition, including interrupted submit recovery, in the source transaction.
CREATE TRIGGER application_needs_input AFTER UPDATE OF status ON applications
WHEN OLD.status <> 'needs_input' AND NEW.status = 'needs_input' AND NEW.needs_input_reason IS NOT NULL
BEGIN
  INSERT INTO notifications (id,kind,dedupe_key,title,body,application_id,metadata_json,channel,paired_at,status,created_at)
  SELECT lower(hex(randomblob(16))), 'application.needs_input', 'application:' || NEW.id || ':' || NEW.updated_at,
    'Needs your input · ' || p.company || ' — ' || p.title, CASE NEW.needs_input_reason
      WHEN 'review_before_submit' THEN 'Your application is ready to review and submit.'
      WHEN 'extension_required' THEN 'Finish applying in your browser with the extension.'
      WHEN 'unresolved_fields' THEN 'Complete the missing required answers.'
      WHEN 'blocker_captcha' THEN 'Complete the CAPTCHA in your browser.'
      WHEN 'blocker_auth' THEN 'Sign in to continue your application.'
      WHEN 'blocker_verification_code' THEN 'The verification code was missing or expired.'
      WHEN 'submit_unconfirmed' THEN 'Check whether the application went through before retrying.'
      ELSE 'Submission stopped. Review the application for details.'
    END,
    NEW.id, json_object('reason',NEW.needs_input_reason,'postingId',p.id), 'linq',
    json_extract(s.connections_json,'$.linq.pairedAt'),
    CASE WHEN json_extract(s.connections_json,'$.linq.enabled') AND json_extract(s.connections_json,'$.linq.chatId') IS NOT NULL
      AND coalesce(json_extract(s.notifications_json,'$.applicationNeedsInput'),1)
      THEN 'pending' ELSE 'skipped' END, NEW.updated_at
  FROM job_postings p LEFT JOIN app_settings s ON s.id=1 WHERE p.id=NEW.job_posting_id
  ON CONFLICT(dedupe_key) DO NOTHING;
END;
