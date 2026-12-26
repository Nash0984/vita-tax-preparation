-- The questions on a 2026 return that only the client may answer: the citizenship
-- and work question on Form 1040, and lines 7 and 8 of Schedule 3-A.
--
-- The answers are among the most sensitive facts the app holds, so they have a
-- table of their own and never sit in the return's form data. They are stored only
-- as an authenticated-encryption envelope (jsonb). The key is never in the database.
-- One row per signer. Rows carry retain_until, like the Form 8879 tables, and use
-- the same row-level security policy as the other tables here.

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.return_client_answers (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  federal_return_id text NOT NULL,
  signer_role text NOT NULL,
  -- The account that answered. Always the signer's own.
  answered_by text NOT NULL,
  -- AES-256-GCM envelope. Never the answers themselves.
  answers_encrypted jsonb NOT NULL,
  answered_at timestamptz NOT NULL,
  retain_until timestamptz NOT NULL,
  CONSTRAINT return_client_answers_one_per_signer UNIQUE (federal_return_id, signer_role),
  CONSTRAINT return_client_answers_signer_known CHECK (signer_role IN ('taxpayer', 'spouse')),
  CONSTRAINT return_client_answers_envelope_shape
    CHECK (answers_encrypted ? 'ct' AND answers_encrypted ? 'tag' AND answers_encrypted ? 'kid')
);

CREATE INDEX IF NOT EXISTS return_client_answers_retain_idx
  ON jawn_vita_efile_diy.return_client_answers (retain_until);

ALTER TABLE jawn_vita_efile_diy.return_client_answers OWNER TO jawn_vita_efile_diy_migrations;
ALTER TABLE jawn_vita_efile_diy.return_client_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.return_client_answers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.return_client_answers;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.return_client_answers
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
REVOKE ALL ON jawn_vita_efile_diy.return_client_answers FROM PUBLIC;
-- DELETE is for the seasonal retention purge and the demo reset only.
GRANT SELECT, INSERT, UPDATE, DELETE ON jawn_vita_efile_diy.return_client_answers TO jawn_vita_efile_diy_runtime;
