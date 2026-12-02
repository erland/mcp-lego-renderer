-- New uploads have verified bytes and a bounded renderer preflight summary.
ALTER TABLE lego.models ADD COLUMN source_stored boolean NOT NULL DEFAULT false,
  ADD COLUMN validation_summary jsonb;
ALTER TABLE lego.models ADD CONSTRAINT models_stored_summary CHECK (
  NOT source_stored OR (validation_status='valid' AND validation_summary IS NOT NULL AND jsonb_typeof(validation_summary)='object'));
ALTER TABLE lego.artifacts ADD COLUMN stored boolean NOT NULL DEFAULT false;
