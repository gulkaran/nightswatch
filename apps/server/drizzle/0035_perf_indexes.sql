CREATE INDEX `idx_trace_steps_app_latest`
  ON `trace_steps` (`application_id`, `started_at`);
--> statement-breakpoint
CREATE INDEX `idx_application_fields_app_pos`
  ON `application_fields` (`application_id`, `position`);
