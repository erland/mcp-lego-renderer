-- Dedicated database and non-owner role lego_runtime must be provisioned first.
CREATE TABLE lego.models (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  source_bytes integer NOT NULL CHECK (source_bytes BETWEEN 1 AND 8388608),
  validation_status text NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending','valid','invalid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id,id),
  UNIQUE (owner_id,id,source_sha256)
);
CREATE INDEX models_owner_cursor ON lego.models(owner_id,id);
CREATE TABLE lego.jobs (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  model_id uuid NOT NULL,
  source_sha256 text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('render','instructions')),
  options jsonb NOT NULL CHECK (jsonb_typeof(options)='object'),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_sha256 text NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','cancelled','needs_recovery')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id,id),
  UNIQUE (owner_id,idempotency_key),
  FOREIGN KEY (owner_id,model_id,source_sha256) REFERENCES lego.models(owner_id,id,source_sha256)
);
CREATE UNIQUE INDEX jobs_one_active_owner ON lego.jobs(owner_id) WHERE status IN ('queued','running','needs_recovery');
CREATE TABLE lego.artifacts (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  job_id uuid NOT NULL,
  file_name text NOT NULL,
  media_type text NOT NULL,
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 33554432),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  provenance jsonb NOT NULL CHECK (jsonb_typeof(provenance)='object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id,job_id,file_name),
  FOREIGN KEY (owner_id,job_id) REFERENCES lego.jobs(owner_id,id),
  CHECK ((file_name IN ('model.png','step.png') AND media_type='image/png')
      OR (file_name='instructions.pdf' AND media_type='application/pdf')
      OR (file_name='bom.csv' AND media_type='text/csv')
      OR (file_name='model.json' AND media_type='application/json'))
);
CREATE INDEX artifacts_owner_job ON lego.artifacts(owner_id,job_id);
ALTER TABLE lego.models ENABLE ROW LEVEL SECURITY;
ALTER TABLE lego.models FORCE ROW LEVEL SECURITY;
ALTER TABLE lego.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE lego.jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE lego.artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE lego.artifacts FORCE ROW LEVEL SECURITY;
CREATE POLICY models_owner ON lego.models USING (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid) WITH CHECK (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid);
CREATE POLICY jobs_owner ON lego.jobs USING (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid) WITH CHECK (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid);
CREATE POLICY artifacts_owner ON lego.artifacts USING (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid) WITH CHECK (owner_id=nullif(current_setting('lego.owner_id',true),'')::uuid);
REVOKE ALL ON SCHEMA lego FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA lego FROM PUBLIC;
GRANT USAGE ON SCHEMA lego TO lego_runtime;
GRANT SELECT, INSERT ON lego.models,lego.jobs,lego.artifacts TO lego_runtime;
