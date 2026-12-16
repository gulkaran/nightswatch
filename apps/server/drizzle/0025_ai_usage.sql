CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY,
  recorded_at TEXT NOT NULL,
  stage TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  input_tokens INTEGER,
  cached_input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd REAL
);
--> statement-breakpoint
CREATE INDEX ai_usage_recorded_at ON ai_usage(recorded_at);
