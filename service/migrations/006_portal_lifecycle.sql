-- Preserve idempotency receipts after deletion. Remove source access and display name.
ALTER TABLE lego.models ADD COLUMN deleted_at timestamptz;
ALTER TABLE lego.jobs ADD COLUMN account_revision uuid;
ALTER TABLE lego.models ADD CONSTRAINT deleted_model_private CHECK (
  deleted_at IS NULL OR (NOT source_stored AND validation_summary IS NULL AND name='[deleted]'));
CREATE INDEX models_retention ON lego.models(owner_id,created_at) WHERE deleted_at IS NULL;
CREATE INDEX artifacts_retention ON lego.artifacts(owner_id,created_at);
CREATE INDEX jobs_owner_daily ON lego.jobs(owner_id,created_at) WHERE dispatch_authorized;
GRANT UPDATE(name,source_stored,validation_summary,deleted_at) ON lego.models TO lego_runtime;
GRANT DELETE ON lego.artifacts TO lego_runtime;

-- Only the restricted, owner-context cancellation operation is exposed to API role.
-- No grant to UPDATE arbitrary job status or release/claim fields.
CREATE FUNCTION lego.cancel_owned_job(job uuid)
RETURNS TABLE(status text,cancel_requested boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE own uuid := nullif(current_setting('lego.owner_id',true),'')::uuid;
BEGIN
  IF own IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE lego.jobs j
    SET cancel_requested=true,
        status=CASE WHEN j.status='queued' THEN 'cancelled' ELSE j.status END,
        phase=CASE WHEN j.status='queued' THEN 'terminal' ELSE j.phase END,
        finished_at=CASE WHEN j.status='queued' THEN now() ELSE j.finished_at END,
        safe_error=CASE WHEN j.status='queued' THEN 'CANCELLED' ELSE j.safe_error END
    WHERE j.owner_id=own AND j.id=job AND j.status IN ('queued','running','needs_recovery')
    RETURNING j.status,j.cancel_requested;
  IF NOT FOUND THEN
    RETURN QUERY SELECT j.status,j.cancel_requested FROM lego.jobs j WHERE j.owner_id=own AND j.id=job;
  END IF;
END $$;
REVOKE ALL ON FUNCTION lego.cancel_owned_job(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lego.cancel_owned_job(uuid) TO lego_runtime;
