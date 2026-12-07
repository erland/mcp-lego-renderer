-- CHANGE-001B1: incompatible model-domain layout. Never delete existing data here.
-- Existing migration transaction, authenticated DDL owner and exclusive locks.
LOCK TABLE lego.models, lego.jobs, lego.artifacts IN ACCESS EXCLUSIVE MODE;
-- FORCE RLS hides legacy rows from a non-superuser owner without owner context.
-- Temporarily remove FORCE only under the exclusive DDL lock and transaction.
-- A failure rolls back the flags and all schema changes.
ALTER TABLE lego.models NO FORCE ROW LEVEL SECURITY;
ALTER TABLE lego.jobs NO FORCE ROW LEVEL SECURITY;
ALTER TABLE lego.artifacts NO FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM lego.models) OR EXISTS (SELECT 1 FROM lego.jobs)
     OR EXISTS (SELECT 1 FROM lego.artifacts) THEN
    RAISE EXCEPTION 'LEGACY_MODEL_DOMAIN_NOT_EMPTY';
  END IF;
END $$;
ALTER TABLE lego.models FORCE ROW LEVEL SECURITY;
ALTER TABLE lego.jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE lego.artifacts FORCE ROW LEVEL SECURITY;

-- Rename the existing immutable upload table and job FK column; PostgreSQL
-- preserves the exact owner/id/hash foreign key, policies, grants and indexes.
ALTER TABLE lego.models RENAME TO model_versions;
ALTER TABLE lego.jobs RENAME COLUMN model_id TO version_id;
CREATE TABLE lego.models (
  id uuid CONSTRAINT library_models_pkey PRIMARY KEY,
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description text CHECK (char_length(description)<=1000),
  next_version_number integer NOT NULL DEFAULT 2 CHECK (next_version_number>=2),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT library_models_owner_id_key UNIQUE(owner_id,id),
  CONSTRAINT library_models_deleted_private CHECK
    (deleted_at IS NULL OR (name='[deleted]' AND description IS NULL))
);
ALTER TABLE lego.models ENABLE ROW LEVEL SECURITY;
ALTER TABLE lego.models FORCE ROW LEVEL SECURITY;
CREATE POLICY library_models_owner ON lego.models
  USING (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid)
  WITH CHECK (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid);
REVOKE ALL ON lego.models FROM PUBLIC;
GRANT SELECT, INSERT ON lego.models TO lego_runtime;
GRANT UPDATE(name,description,next_version_number,updated_at,deleted_at) ON lego.models TO lego_runtime;
GRANT SELECT ON lego.models TO lego_dispatch_runtime;
ALTER TABLE lego.model_versions
  ADD COLUMN model_id uuid NOT NULL,
  ADD COLUMN version_number integer NOT NULL CHECK(version_number>=1),
  ADD COLUMN comment text CHECK(char_length(comment)<=1000),
  ADD CONSTRAINT model_versions_owner_model_fk FOREIGN KEY(owner_id,model_id)
    REFERENCES lego.models(owner_id,id),
  ADD CONSTRAINT model_versions_owner_number_key UNIQUE(owner_id,model_id,version_number),
  ADD CONSTRAINT model_versions_deleted_comment CHECK(deleted_at IS NULL OR comment IS NULL);
-- Temporary v1 display name on version rows is retained until B2/C; it is
-- not the logical model identity. Only deletion can scrub the comment.
GRANT UPDATE(comment) ON lego.model_versions TO lego_runtime;
CREATE INDEX library_models_owner_active ON lego.models(owner_id,id) WHERE deleted_at IS NULL;
CREATE INDEX model_versions_owner_active ON lego.model_versions(owner_id,model_id,version_number DESC) WHERE deleted_at IS NULL;
CREATE INDEX jobs_owner_version ON lego.jobs(owner_id,version_id,created_at DESC,id);
