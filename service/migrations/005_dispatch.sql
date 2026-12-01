-- Prior metadata-only reservations are deliberately not eligible for execution.
ALTER TABLE lego.jobs ADD COLUMN dispatch_authorized boolean NOT NULL DEFAULT false,
  ADD COLUMN release jsonb,
  ADD COLUMN claim_id uuid,
  ADD COLUMN heartbeat_at timestamptz,
  ADD COLUMN started_at timestamptz,
  ADD COLUMN finished_at timestamptz,
  ADD COLUMN cancel_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN sandbox_id text CHECK(sandbox_id ~ '^sb-[A-Za-z0-9_-]{1,128}$'),
  ADD COLUMN phase text NOT NULL DEFAULT 'queued' CHECK(phase IN ('queued','preflight','creating','transferring','rendering','collecting','cleanup','terminal')),
  ADD COLUMN safe_error text CHECK(safe_error IN ('CANCELLED','TIMEOUT','NEEDS_RECOVERY','MODAL_NOT_CONNECTED','ACCOUNT_CHANGED','INVALID_MODEL','INTEGRITY_FAILED','RENDER_FAILED','RESOURCE_LIMIT','DB_UNAVAILABLE')),
  ADD CONSTRAINT dispatch_release CHECK (NOT dispatch_authorized OR (release IS NOT NULL AND jsonb_typeof(release)='object'));
CREATE INDEX jobs_dispatch_queue ON lego.jobs(created_at,id) WHERE dispatch_authorized AND status='queued';
CREATE POLICY jobs_dispatcher ON lego.jobs TO lego_dispatch_runtime USING(dispatch_authorized) WITH CHECK(dispatch_authorized);
GRANT USAGE ON SCHEMA lego TO lego_dispatch_runtime;
GRANT SELECT ON lego.jobs,lego.models,lego.artifacts TO lego_dispatch_runtime;
GRANT INSERT ON lego.artifacts TO lego_dispatch_runtime;
GRANT UPDATE(status,claim_id,heartbeat_at,started_at,finished_at,cancel_requested,sandbox_id,phase,safe_error) ON lego.jobs TO lego_dispatch_runtime;
