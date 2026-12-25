-- jawn_vita_efile_diy clean baseline: exact ordered SQL from former migration chain.

-- BEGIN FORMER MIGRATION 0000_vita_tenant_rls.sql
-- jawn_vita_efile_diy baseline. Apply only as the dedicated schema owner/migration role,
-- never as the jawn_vita_efile_diy runtime role. This migration does not touch public.
DO $$
DECLARE existing pg_roles%ROWTYPE;
BEGIN
  IF current_user = 'jawn_vita_efile_diy_runtime' THEN
    RAISE EXCEPTION 'migration must run as schema owner, never jawn_vita_efile_diy_runtime';
  END IF;
  -- The database administrator creates this role once, before the first
  -- migration (README, "Database accounts"). Migrations change schema only:
  -- PostgreSQL 16 lets only a superuser change SUPERUSER, and only a role with
  -- BYPASSRLS change BYPASSRLS.
  SELECT * INTO existing FROM pg_roles WHERE rolname = 'jawn_vita_efile_diy_runtime';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jawn_vita_efile_diy_runtime must exist before migration';
  ELSIF existing.rolsuper OR existing.rolbypassrls OR existing.rolinherit
     OR existing.rolcreatedb OR existing.rolcreaterole OR NOT existing.rolcanlogin THEN
    RAISE EXCEPTION 'jawn_vita_efile_diy exists but is not a restricted LOGIN runtime role';
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS jawn_vita_efile_diy AUTHORIZATION CURRENT_USER;
REVOKE ALL ON SCHEMA jawn_vita_efile_diy FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA jawn_vita_efile_diy FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA jawn_vita_efile_diy FROM PUBLIC;
GRANT USAGE ON SCHEMA jawn_vita_efile_diy TO jawn_vita_efile_diy_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA jawn_vita_efile_diy REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA jawn_vita_efile_diy REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA jawn_vita_efile_diy REVOKE ALL ON TABLES FROM jawn_vita_efile_diy_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA jawn_vita_efile_diy REVOKE ALL ON SEQUENCES FROM jawn_vita_efile_diy_runtime;

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.users (
  id text PRIMARY KEY, username varchar(255) NOT NULL UNIQUE, password_hash text NOT NULL,
  role varchar(40) NOT NULL DEFAULT 'taxpayer', tenant_id varchar(128) NOT NULL DEFAULT 'default',
  active boolean NOT NULL DEFAULT true, vita_certification_level varchar(40),
  vita_certification_date timestamp, vita_certification_expiry timestamp,
  vita_certification_number varchar(128), created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_intake_sessions (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', taxpayer_user_id text,
  assigned_volunteer_id text, tax_year integer NOT NULL DEFAULT 2024,
  workflow_state varchar(64) NOT NULL DEFAULT 'intake_before_consent',
  primary_first_name text, primary_last_name text, marital_status_dec31 varchar(32),
  primary_id_verification_status varchar(32), primary_id_verification_confidence integer, primary_id_verified_at timestamp,
  primary_ssn_verification_status varchar(32), primary_ssn_verification_confidence integer, primary_ssn_verified_at timestamp,
  primary_selfie_match_status varchar(32), primary_selfie_match_confidence integer, primary_selfie_matched_at timestamp,
  spouse_id_verification_status varchar(32), document_verification_complete boolean DEFAULT false,
  document_verification_score integer, document_verification_flags jsonb,
  last_outgoing_communication_at timestamp, last_incoming_communication_at timestamp, sla_breach_at timestamp,
  is_sla_critical boolean DEFAULT false, retention_category varchar(32) NOT NULL DEFAULT 'tax_7yr',
  retention_deadline timestamp, purge_eligible_at timestamp, purged_at timestamp, legal_hold boolean NOT NULL DEFAULT false,
  metadata jsonb, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.federal_tax_returns (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', intake_session_id text, taxpayer_user_id text,
  tax_year integer NOT NULL DEFAULT 2024, filing_status varchar(32), adjusted_gross_income integer, taxable_income integer,
  total_tax integer, refund_amount integer, form1040_data jsonb, form1040_xml text,
  efile_status varchar(32) NOT NULL DEFAULT 'draft', efile_transmission_id text, submission_id text,
  efile_submitted_at timestamp, efile_accepted_at timestamp, efile_rejection_reason text, reject_code varchar(64),
  reject_reason text, retry_count integer NOT NULL DEFAULT 0, next_retry_at timestamp, is_amended boolean NOT NULL DEFAULT false,
  original_return_id text, amendment_reason text, validation_errors jsonb, quality_review jsonb,
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.maryland_tax_returns (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', federal_return_id text NOT NULL,
  tax_year integer NOT NULL DEFAULT 2024, filing_status varchar(32), county_code varchar(64), maryland_agi integer,
  maryland_tax integer, county_tax integer, state_refund integer, form502_data jsonb, form502_xml text,
  efile_status varchar(32) NOT NULL DEFAULT 'draft', efile_transmission_id text, submission_id text,
  efile_submitted_at timestamp, efile_accepted_at timestamp, efile_rejection_reason text, reject_code varchar(64),
  reject_reason text, retry_count integer NOT NULL DEFAULT 0, is_amended boolean NOT NULL DEFAULT false,
  original_return_id text, amendment_reason text, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.efile_transmissions (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', return_id text NOT NULL,
  return_type varchar(16) NOT NULL DEFAULT 'federal', attempt integer NOT NULL DEFAULT 1, status varchar(32) NOT NULL DEFAULT 'pending',
  submission_id text, endpoint text, http_status integer, classification varchar(32), reject_code varchar(64), reject_reason text,
  error_message text, request_bytes integer, response_snippet text, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.consent_records (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', intake_session_id text, return_id text, user_id text,
  consent_type varchar(64) NOT NULL, form_version varchar(64) NOT NULL, ip varchar(64), user_agent text,
  granted_at timestamp NOT NULL DEFAULT now(), revoked_at timestamp, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.signature_records (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', return_id text NOT NULL, intake_session_id text,
  signer_user_id text, signer_role varchar(32) NOT NULL, document_hash text NOT NULL, signature_method varchar(32) NOT NULL,
  typed_name text, hmac text NOT NULL, ip varchar(64), user_agent text, signed_at timestamp NOT NULL DEFAULT now(),
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.ero_attestations (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', return_id text NOT NULL,
  preparer_user_id text NOT NULL, reviewer_user_id text, attestation_text text, attested_at timestamp,
  reviewed_at timestamp, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.audit_logs (
  id text PRIMARY KEY, seq bigserial NOT NULL, timestamp timestamp NOT NULL DEFAULT now(),
  tenant_id varchar(128) NOT NULL DEFAULT 'default', user_id text, action varchar(128) NOT NULL,
  resource_type varchar(64), resource_id text, outcome varchar(32) NOT NULL DEFAULT 'success',
  details_json jsonb, prev_hash text, entry_hash text NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.fti_access_logs (
  id text PRIMARY KEY, timestamp timestamp NOT NULL DEFAULT now(), tenant_id varchar(128) NOT NULL DEFAULT 'default',
  user_id text, operation varchar(32) NOT NULL, resource_type varchar(64), resource_id text, field_keys text[],
  ip varchar(64), user_agent text, session_id text, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.statutory_sources (
  id text PRIMARY KEY, jurisdiction_code varchar(16) NOT NULL, program_code varchar(32) NOT NULL,
  source_type varchar(32) NOT NULL, citation text NOT NULL, title text NOT NULL, full_text text NOT NULL,
  source_url text, parent_citation text, cross_references jsonb, metadata jsonb, version varchar(16) NOT NULL DEFAULT '1.0',
  is_active boolean NOT NULL DEFAULT true, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.county_tax_rates (
  id text PRIMARY KEY, county_name varchar(128) NOT NULL, county_code varchar(64), tax_year integer NOT NULL,
  rate_basis_points integer, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.benefit_programs (
  id text PRIMARY KEY, code varchar(64) NOT NULL UNIQUE, name text NOT NULL, jurisdiction_code varchar(16),
  active boolean NOT NULL DEFAULT true, metadata jsonb, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.documents (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default', benefit_program_id text, program_id text,
  title text, filename text, original_name text, status varchar(32) NOT NULL DEFAULT 'processed', created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.document_chunks (
  id text PRIMARY KEY, document_id text NOT NULL, content text NOT NULL, page_number integer, embeddings text,
  metadata jsonb, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.session (
  sid varchar PRIMARY KEY, sess jsonb NOT NULL, expire timestamp(6) NOT NULL
);

CREATE INDEX IF NOT EXISTS vita_intake_tenant_idx ON jawn_vita_efile_diy.vita_intake_sessions (tenant_id);
CREATE INDEX IF NOT EXISTS vita_intake_workflow_idx ON jawn_vita_efile_diy.vita_intake_sessions (workflow_state);
CREATE INDEX IF NOT EXISTS fed_return_tenant_idx ON jawn_vita_efile_diy.federal_tax_returns (tenant_id);
CREATE INDEX IF NOT EXISTS fed_return_status_idx ON jawn_vita_efile_diy.federal_tax_returns (efile_status);
CREATE INDEX IF NOT EXISTS md_return_fed_idx ON jawn_vita_efile_diy.maryland_tax_returns (federal_return_id);
CREATE INDEX IF NOT EXISTS efile_tx_return_idx ON jawn_vita_efile_diy.efile_transmissions (return_id);
CREATE INDEX IF NOT EXISTS consent_session_idx ON jawn_vita_efile_diy.consent_records (intake_session_id);
CREATE INDEX IF NOT EXISTS consent_return_idx ON jawn_vita_efile_diy.consent_records (return_id);
CREATE INDEX IF NOT EXISTS signature_return_idx ON jawn_vita_efile_diy.signature_records (return_id);
CREATE INDEX IF NOT EXISTS ero_attest_return_idx ON jawn_vita_efile_diy.ero_attestations (return_id);
CREATE INDEX IF NOT EXISTS audit_tenant_idx ON jawn_vita_efile_diy.audit_logs (tenant_id);
CREATE INDEX IF NOT EXISTS audit_resource_idx ON jawn_vita_efile_diy.audit_logs (resource_type, resource_id);
CREATE INDEX IF NOT EXISTS fti_tenant_idx ON jawn_vita_efile_diy.fti_access_logs (tenant_id);
CREATE INDEX IF NOT EXISTS fti_resource_idx ON jawn_vita_efile_diy.fti_access_logs (resource_type, resource_id);
CREATE INDEX IF NOT EXISTS doc_chunk_document_idx ON jawn_vita_efile_diy.document_chunks (document_id);

DO $$
DECLARE tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['vita_intake_sessions','federal_tax_returns','maryland_tax_returns',
    'efile_transmissions','consent_records','signature_records','ero_attestations','audit_logs','fti_access_logs','documents']
  LOOP
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.%I', tenant_table);
    EXECUTE format('CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))', tenant_table);
  END LOOP;
END $$;
ALTER TABLE jawn_vita_efile_diy.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.users;
DROP POLICY IF EXISTS vita_auth_bootstrap ON jawn_vita_efile_diy.users;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.users
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
CREATE POLICY vita_auth_bootstrap ON jawn_vita_efile_diy.users FOR SELECT
  USING (current_setting('app.auth_bootstrap', true) = '1');
ALTER TABLE jawn_vita_efile_diy.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.document_chunks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.document_chunks;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.document_chunks
  USING (EXISTS (SELECT 1 FROM jawn_vita_efile_diy.documents d WHERE d.id = document_id
    AND d.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')))
  WITH CHECK (EXISTS (SELECT 1 FROM jawn_vita_efile_diy.documents d WHERE d.id = document_id
    AND d.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE jawn_vita_efile_diy.users, jawn_vita_efile_diy.vita_intake_sessions,
  jawn_vita_efile_diy.federal_tax_returns, jawn_vita_efile_diy.maryland_tax_returns, jawn_vita_efile_diy.efile_transmissions,
  jawn_vita_efile_diy.consent_records, jawn_vita_efile_diy.signature_records, jawn_vita_efile_diy.ero_attestations, jawn_vita_efile_diy.audit_logs,
  jawn_vita_efile_diy.fti_access_logs, jawn_vita_efile_diy.documents, jawn_vita_efile_diy.document_chunks, jawn_vita_efile_diy.session TO jawn_vita_efile_diy_runtime;
GRANT SELECT ON TABLE jawn_vita_efile_diy.statutory_sources, jawn_vita_efile_diy.county_tax_rates, jawn_vita_efile_diy.benefit_programs TO jawn_vita_efile_diy_runtime;
GRANT USAGE, SELECT ON SEQUENCE jawn_vita_efile_diy.audit_logs_seq_seq TO jawn_vita_efile_diy_runtime;

-- END FORMER MIGRATION 0000_vita_tenant_rls.sql

-- BEGIN FORMER MIGRATION 0001_vita_boundary_evidence.sql
-- Forward-only runtime boundary evidence for jawn_vita_efile_diy.
-- The database administrator creates jawn_vita_efile_diy_migrations once,
-- before the first migration (README, "Database accounts").
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname = 'jawn_vita_efile_diy_migrations'
       AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit
  ) THEN
    RAISE EXCEPTION 'jawn_vita_efile_diy_migrations must exist as NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT before migration';
  END IF;
END $$;
ALTER SCHEMA jawn_vita_efile_diy OWNER TO jawn_vita_efile_diy_migrations;

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.audit_event (
  id BIGSERIAL PRIMARY KEY,
  event_type TEXT NOT NULL,
  subject_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE jawn_vita_efile_diy.audit_event OWNER TO jawn_vita_efile_diy_migrations;
ALTER TABLE jawn_vita_efile_diy.audit_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.audit_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_audit_read ON jawn_vita_efile_diy.audit_event;
CREATE POLICY vita_audit_read ON jawn_vita_efile_diy.audit_event
  FOR SELECT USING (current_setting('app.product_id', true) = 'jawn_vita_efile_diy');
GRANT SELECT ON jawn_vita_efile_diy.audit_event TO jawn_vita_efile_diy_runtime;

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.migration_history (
  migration_id TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE jawn_vita_efile_diy.migration_history OWNER TO jawn_vita_efile_diy_migrations;
INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0001_vita_boundary_evidence', 'forward-only-boundary-v1')
ON CONFLICT (migration_id) DO NOTHING;
REVOKE ALL ON jawn_vita_efile_diy.migration_history FROM PUBLIC;
GRANT SELECT ON jawn_vita_efile_diy.migration_history TO jawn_vita_efile_diy_runtime;
-- END FORMER MIGRATION 0001_vita_boundary_evidence.sql


-- BEGIN FORMER MIGRATION 0002_vita_site_operations.sql
-- Forward-only VITA site operations records. Tenant identity is always derived
-- from app.tenant_id; clients never provide tenant_id.
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_sponsors (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  name varchar(255) NOT NULL, contact_name varchar(255), contact_email varchar(255),
  contact_phone varchar(64), active boolean NOT NULL DEFAULT true,
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT vita_sponsors_name_nonempty CHECK (length(trim(name)) > 0)
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_sites (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  sponsor_id text NOT NULL, name varchar(255) NOT NULL, address_line1 text NOT NULL,
  address_line2 text, city varchar(128) NOT NULL, state varchar(2) NOT NULL,
  postal_code varchar(20) NOT NULL, contact_name varchar(255), contact_email varchar(255),
  contact_phone varchar(64), active boolean NOT NULL DEFAULT true,
  appointment_capacity integer NOT NULL DEFAULT 0 CHECK (appointment_capacity >= 0),
  concurrent_capacity integer NOT NULL DEFAULT 0 CHECK (concurrent_capacity >= 0),
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT vita_sites_name_nonempty CHECK (length(trim(name)) > 0)
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.volunteer_certifications (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  volunteer_user_id text NOT NULL, level varchar(40) NOT NULL,
  certification_number varchar(128) NOT NULL, issued_at timestamp NOT NULL,
  expires_at timestamp NOT NULL, verification_status varchar(32) NOT NULL DEFAULT 'pending',
  verified_by_user_id text, verified_at timestamp,
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT volunteer_certification_dates CHECK (expires_at > issued_at),
  CONSTRAINT volunteer_certification_verification CHECK (
    (verification_status = 'verified' AND verified_by_user_id IS NOT NULL AND verified_at IS NOT NULL)
    OR verification_status IN ('pending', 'rejected')
  )
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.volunteer_site_assignments (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  volunteer_user_id text NOT NULL, site_id text NOT NULL, role varchar(40) NOT NULL,
  status varchar(32) NOT NULL DEFAULT 'active', starts_at timestamp NOT NULL,
  ends_at timestamp, weekly_capacity_hours integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT volunteer_assignment_dates CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT volunteer_assignment_capacity CHECK (weekly_capacity_hours >= 0)
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_site_hours (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  site_id text NOT NULL, weekday integer NOT NULL, open_time varchar(5), close_time varchar(5),
  closed boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT vita_site_hours_weekday CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT vita_site_hours_open_state CHECK (
    (closed = true AND open_time IS NULL AND close_time IS NULL)
    OR (closed = false AND open_time IS NOT NULL AND close_time IS NOT NULL AND close_time > open_time)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS vita_sponsors_tenant_name_idx
  ON jawn_vita_efile_diy.vita_sponsors (tenant_id, name);
CREATE UNIQUE INDEX IF NOT EXISTS vita_sites_tenant_name_idx
  ON jawn_vita_efile_diy.vita_sites (tenant_id, name);
CREATE UNIQUE INDEX IF NOT EXISTS volunteer_certifications_tenant_number_idx
  ON jawn_vita_efile_diy.volunteer_certifications (tenant_id, certification_number);
CREATE UNIQUE INDEX IF NOT EXISTS vita_site_hours_site_weekday_idx
  ON jawn_vita_efile_diy.vita_site_hours (site_id, weekday);
CREATE INDEX IF NOT EXISTS vita_sponsors_tenant_idx ON jawn_vita_efile_diy.vita_sponsors (tenant_id);
CREATE INDEX IF NOT EXISTS vita_sites_tenant_idx ON jawn_vita_efile_diy.vita_sites (tenant_id);
CREATE INDEX IF NOT EXISTS vita_sites_sponsor_idx ON jawn_vita_efile_diy.vita_sites (sponsor_id);
CREATE INDEX IF NOT EXISTS volunteer_certifications_tenant_idx ON jawn_vita_efile_diy.volunteer_certifications (tenant_id);
CREATE INDEX IF NOT EXISTS volunteer_certifications_volunteer_idx ON jawn_vita_efile_diy.volunteer_certifications (volunteer_user_id);
CREATE INDEX IF NOT EXISTS volunteer_assignments_tenant_idx ON jawn_vita_efile_diy.volunteer_site_assignments (tenant_id);
CREATE INDEX IF NOT EXISTS volunteer_assignments_site_idx ON jawn_vita_efile_diy.volunteer_site_assignments (site_id);
CREATE INDEX IF NOT EXISTS volunteer_assignments_volunteer_idx ON jawn_vita_efile_diy.volunteer_site_assignments (volunteer_user_id);
CREATE INDEX IF NOT EXISTS volunteer_assignments_active_idx ON jawn_vita_efile_diy.volunteer_site_assignments (tenant_id, status);
CREATE INDEX IF NOT EXISTS vita_site_hours_tenant_idx ON jawn_vita_efile_diy.vita_site_hours (tenant_id);

CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_id_id_idx
  ON jawn_vita_efile_diy.users (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS vita_sponsors_tenant_id_id_idx
  ON jawn_vita_efile_diy.vita_sponsors (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS vita_sites_tenant_id_id_idx
  ON jawn_vita_efile_diy.vita_sites (tenant_id, id);
ALTER TABLE jawn_vita_efile_diy.vita_sites
  ADD CONSTRAINT vita_sites_sponsor_tenant_fk
  FOREIGN KEY (tenant_id, sponsor_id)
  REFERENCES jawn_vita_efile_diy.vita_sponsors (tenant_id, id);
ALTER TABLE jawn_vita_efile_diy.volunteer_certifications
  ADD CONSTRAINT volunteer_certifications_user_tenant_fk
  FOREIGN KEY (tenant_id, volunteer_user_id)
  REFERENCES jawn_vita_efile_diy.users (tenant_id, id);
ALTER TABLE jawn_vita_efile_diy.volunteer_certifications
  ADD CONSTRAINT volunteer_certifications_verifier_tenant_fk
  FOREIGN KEY (tenant_id, verified_by_user_id)
  REFERENCES jawn_vita_efile_diy.users (tenant_id, id);
ALTER TABLE jawn_vita_efile_diy.volunteer_site_assignments
  ADD CONSTRAINT volunteer_assignments_user_tenant_fk
  FOREIGN KEY (tenant_id, volunteer_user_id)
  REFERENCES jawn_vita_efile_diy.users (tenant_id, id);
ALTER TABLE jawn_vita_efile_diy.volunteer_site_assignments
  ADD CONSTRAINT volunteer_assignments_site_tenant_fk
  FOREIGN KEY (tenant_id, site_id)
  REFERENCES jawn_vita_efile_diy.vita_sites (tenant_id, id);
ALTER TABLE jawn_vita_efile_diy.vita_site_hours
  ADD CONSTRAINT vita_site_hours_site_tenant_fk
  FOREIGN KEY (tenant_id, site_id)
  REFERENCES jawn_vita_efile_diy.vita_sites (tenant_id, id);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'vita_sponsors','vita_sites','volunteer_certifications',
    'volunteer_site_assignments','vita_site_hours'
  ] LOOP
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.%I', table_name);
    EXECUTE format(
      'CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      table_name
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON jawn_vita_efile_diy.%I TO jawn_vita_efile_diy_runtime', table_name);
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I OWNER TO jawn_vita_efile_diy_migrations', table_name);
  END LOOP;
END $$;

INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0002_vita_site_operations', 'forward-only-site-operations-v1')
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0002_vita_site_operations.sql


-- BEGIN FORMER MIGRATION 0003_audit_transaction_integrity.sql
-- Strengthen product-local audit evidence without rewriting migration history.
-- Existing unprefixed SHA-256 rows remain readable; new rows are authenticated
-- by the application with HMAC-SHA-256 using a key held outside PostgreSQL.

ALTER TABLE jawn_vita_efile_diy.audit_logs
  ALTER COLUMN timestamp TYPE timestamptz
    USING timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at TYPE timestamptz
    USING created_at AT TIME ZONE 'UTC';

ALTER TABLE jawn_vita_efile_diy.fti_access_logs
  ALTER COLUMN timestamp TYPE timestamptz
    USING timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at TYPE timestamptz
    USING created_at AT TIME ZONE 'UTC';

CREATE INDEX IF NOT EXISTS audit_logs_tenant_seq_idx
  ON jawn_vita_efile_diy.audit_logs (tenant_id, seq DESC);

REVOKE UPDATE, DELETE, TRUNCATE
  ON jawn_vita_efile_diy.audit_logs,
     jawn_vita_efile_diy.fti_access_logs
  FROM jawn_vita_efile_diy_runtime;

CREATE OR REPLACE FUNCTION jawn_vita_efile_diy.prevent_audit_record_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'audit evidence is append-only';
END;
$$;

ALTER FUNCTION jawn_vita_efile_diy.prevent_audit_record_mutation()
  OWNER TO jawn_vita_efile_diy_migrations;

DROP TRIGGER IF EXISTS audit_logs_append_only
  ON jawn_vita_efile_diy.audit_logs;
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON jawn_vita_efile_diy.audit_logs
  FOR EACH ROW EXECUTE FUNCTION
    jawn_vita_efile_diy.prevent_audit_record_mutation();

DROP TRIGGER IF EXISTS fti_access_logs_append_only
  ON jawn_vita_efile_diy.fti_access_logs;
CREATE TRIGGER fti_access_logs_append_only
  BEFORE UPDATE OR DELETE ON jawn_vita_efile_diy.fti_access_logs
  FOR EACH ROW EXECUTE FUNCTION
    jawn_vita_efile_diy.prevent_audit_record_mutation();

INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0003_audit_transaction_integrity', 'forward-only-audit-integrity-v1')
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0003_audit_transaction_integrity.sql


-- BEGIN FORMER MIGRATION 0004_assignment_qualification_integrity.sql
-- Constrain certification vocabulary and assignment records to product roles.
-- Historical UI values that confused duties with certification levels are
-- conservatively downgraded; they cannot authorize privileged assignments.

UPDATE jawn_vita_efile_diy.volunteer_certifications
SET level = 'basic',
    updated_at = now()
WHERE level IN ('quality_reviewer', 'site_coordinator');

ALTER TABLE jawn_vita_efile_diy.volunteer_certifications
  ADD CONSTRAINT volunteer_certification_level
  CHECK (level IN ('basic', 'advanced'));

ALTER TABLE jawn_vita_efile_diy.volunteer_site_assignments
  ADD CONSTRAINT volunteer_assignment_role
  CHECK (role IN ('volunteer_preparer', 'quality_reviewer', 'site_coordinator')),
  ADD CONSTRAINT volunteer_assignment_status
  CHECK (status IN ('active', 'inactive', 'ended'));

INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES (
  '0004_assignment_qualification_integrity',
  'forward-only-assignment-qualification-v1'
)
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0004_assignment_qualification_integrity.sql


-- BEGIN FORMER MIGRATION 0005_post_filing_cases.sql
-- Forward-only post-filing case aggregate.  Text fields are explicitly safe
-- summaries; FTI and taxpayer names must never be put in audit/report output.
CREATE TABLE jawn_vita_efile_diy.post_filing_cases (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  taxpayer_user_id text NOT NULL, federal_return_id text,
  category varchar(32) NOT NULL CHECK (category IN
    ('amendment','irs_notice','state_notice','refund_delay','payment_problem',
     'identity_theft_fraud','filing_deadline','other')),
  status varchar(32) NOT NULL DEFAULT 'open' CHECK (status IN
    ('open','waiting_for_taxpayer','in_review','escalated','resolved','closed')),
  priority varchar(16) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  safe_summary varchar(500) NOT NULL CHECK (length(trim(safe_summary)) > 0),
  safe_description text NOT NULL CHECK (length(trim(safe_description)) > 0),
  language_code varchar(16) NOT NULL DEFAULT 'en',
  assigned_to_user_id text, due_at timestamp,
  escalation_reason varchar(500), escalated_at timestamp,
  resolution_code varchar(64), resolution_summary varchar(500), resolved_at timestamp, closed_at timestamp,
  retention_deadline timestamp, legal_hold boolean NOT NULL DEFAULT false,
  created_by_user_id text NOT NULL, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(),
  CHECK ((status <> 'escalated') OR (escalation_reason IS NOT NULL AND escalated_at IS NOT NULL)),
  CHECK ((status NOT IN ('resolved','closed')) OR resolved_at IS NOT NULL),
  CHECK ((status <> 'closed') OR closed_at IS NOT NULL)
);
CREATE TABLE jawn_vita_efile_diy.post_filing_case_events (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  case_id text NOT NULL, actor_user_id text NOT NULL, event_type varchar(32) NOT NULL,
  safe_note varchar(2000), taxpayer_visible boolean NOT NULL DEFAULT false, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE jawn_vita_efile_diy.operational_evidence (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  kind varchar(64) NOT NULL CHECK (kind IN ('code','database','irs_authorization','backup_restore','retention_authority','accessibility','security')),
  observed_at timestamp NOT NULL, expires_at timestamp, result varchar(16) NOT NULL CHECK (result IN ('pass','fail')),
  reference varchar(500), digest varchar(256), created_by_user_id text NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX post_filing_cases_tenant_id_idx ON jawn_vita_efile_diy.post_filing_cases(tenant_id,id);
CREATE UNIQUE INDEX post_filing_case_events_tenant_id_idx ON jawn_vita_efile_diy.post_filing_case_events(tenant_id,id);
CREATE UNIQUE INDEX operational_evidence_tenant_id_idx ON jawn_vita_efile_diy.operational_evidence(tenant_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS federal_returns_tenant_id_idx ON jawn_vita_efile_diy.federal_tax_returns(tenant_id,id);
CREATE INDEX post_filing_cases_tenant_status_idx ON jawn_vita_efile_diy.post_filing_cases(tenant_id,status);
CREATE INDEX post_filing_cases_tenant_category_idx ON jawn_vita_efile_diy.post_filing_cases(tenant_id,category);
CREATE INDEX post_filing_cases_taxpayer_idx ON jawn_vita_efile_diy.post_filing_cases(tenant_id,taxpayer_user_id);
CREATE INDEX post_filing_cases_due_idx ON jawn_vita_efile_diy.post_filing_cases(tenant_id,due_at);
CREATE UNIQUE INDEX post_filing_cases_active_return_category_idx
  ON jawn_vita_efile_diy.post_filing_cases(tenant_id, federal_return_id, category)
  WHERE federal_return_id IS NOT NULL AND status NOT IN ('resolved','closed');
CREATE INDEX post_filing_case_events_case_idx ON jawn_vita_efile_diy.post_filing_case_events(tenant_id,case_id,created_at);
CREATE INDEX operational_evidence_kind_idx ON jawn_vita_efile_diy.operational_evidence(tenant_id,kind,observed_at);
ALTER TABLE jawn_vita_efile_diy.post_filing_cases
  ADD CONSTRAINT post_filing_cases_taxpayer_fk FOREIGN KEY (tenant_id,taxpayer_user_id) REFERENCES jawn_vita_efile_diy.users(tenant_id,id),
  ADD CONSTRAINT post_filing_cases_return_fk FOREIGN KEY (tenant_id,federal_return_id) REFERENCES jawn_vita_efile_diy.federal_tax_returns(tenant_id,id),
  ADD CONSTRAINT post_filing_cases_assignee_fk FOREIGN KEY (tenant_id,assigned_to_user_id) REFERENCES jawn_vita_efile_diy.users(tenant_id,id),
  ADD CONSTRAINT post_filing_cases_creator_fk FOREIGN KEY (tenant_id,created_by_user_id) REFERENCES jawn_vita_efile_diy.users(tenant_id,id);
ALTER TABLE jawn_vita_efile_diy.post_filing_case_events
  ADD CONSTRAINT post_filing_case_events_case_fk FOREIGN KEY (tenant_id,case_id) REFERENCES jawn_vita_efile_diy.post_filing_cases(tenant_id,id),
  ADD CONSTRAINT post_filing_case_events_actor_fk FOREIGN KEY (tenant_id,actor_user_id) REFERENCES jawn_vita_efile_diy.users(tenant_id,id);
ALTER TABLE jawn_vita_efile_diy.operational_evidence
  ADD CONSTRAINT operational_evidence_creator_fk FOREIGN KEY (tenant_id,created_by_user_id) REFERENCES jawn_vita_efile_diy.users(tenant_id,id);
CREATE OR REPLACE FUNCTION jawn_vita_efile_diy.reject_case_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'post-filing case events are append-only'; END $$;
CREATE TRIGGER post_filing_case_events_append_only BEFORE UPDATE OR DELETE ON jawn_vita_efile_diy.post_filing_case_events
FOR EACH ROW EXECUTE FUNCTION jawn_vita_efile_diy.reject_case_event_mutation();
DO $$ DECLARE n text; BEGIN FOREACH n IN ARRAY ARRAY['post_filing_cases','post_filing_case_events','operational_evidence'] LOOP
 EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I ENABLE ROW LEVEL SECURITY',n);
 EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I FORCE ROW LEVEL SECURITY',n);
 EXECUTE format('CREATE POLICY post_filing_tenant ON jawn_vita_efile_diy.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),''''))',n);
 IF n = 'operational_evidence' THEN
   EXECUTE format('GRANT SELECT ON jawn_vita_efile_diy.%I TO jawn_vita_efile_diy_runtime',n);
 ELSE
   EXECUTE format('GRANT SELECT, INSERT, UPDATE ON jawn_vita_efile_diy.%I TO jawn_vita_efile_diy_runtime',n);
 END IF;
 EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I OWNER TO jawn_vita_efile_diy_migrations',n);
 END LOOP; END $$;
INSERT INTO jawn_vita_efile_diy.migration_history (migration_id,checksum) VALUES ('0005_post_filing_cases','forward-only-post-filing-cases-v1') ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0005_post_filing_cases.sql


-- BEGIN FORMER MIGRATION 0005_taxpayer_documents_requests.sql
-- Taxpayer-local document metadata and requests. File bytes are never stored here;
-- object_path points to the product's configured object storage.
CREATE TABLE jawn_vita_efile_diy.taxpayer_tax_documents (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  taxpayer_user_id text NOT NULL, intake_session_id text, return_id text,
  return_type varchar(16) DEFAULT 'federal', document_type varchar(64) NOT NULL,
  status varchar(32) NOT NULL DEFAULT 'uploaded', original_filename text NOT NULL,
  content_type varchar(128) NOT NULL, byte_size integer NOT NULL,
  object_path text NOT NULL, checksum text,
  review_status varchar(32) NOT NULL DEFAULT 'pending', review_notes text,
  reviewed_by_user_id text, reviewed_at timestamp,
  extraction_status varchar(32) NOT NULL DEFAULT 'unavailable',
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT taxpayer_tax_documents_byte_size CHECK (byte_size >= 0),
  CONSTRAINT taxpayer_tax_documents_extraction CHECK (extraction_status = 'unavailable')
);
CREATE TABLE jawn_vita_efile_diy.taxpayer_document_requests (
  id text PRIMARY KEY, tenant_id varchar(128) NOT NULL DEFAULT 'default',
  taxpayer_user_id text NOT NULL, intake_session_id text, return_id text,
  return_type varchar(16) DEFAULT 'federal', document_type varchar(64) NOT NULL,
  status varchar(32) NOT NULL DEFAULT 'requested', due_date timestamp, notes text,
  requested_by_user_id text NOT NULL, fulfilled_by_document_id text,
  fulfilled_at timestamp, created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX taxpayer_docs_tenant_idx ON jawn_vita_efile_diy.taxpayer_tax_documents (tenant_id);
CREATE INDEX taxpayer_docs_owner_idx ON jawn_vita_efile_diy.taxpayer_tax_documents (tenant_id, taxpayer_user_id);
CREATE UNIQUE INDEX taxpayer_docs_object_path_idx ON jawn_vita_efile_diy.taxpayer_tax_documents (object_path);
CREATE INDEX taxpayer_doc_requests_tenant_idx ON jawn_vita_efile_diy.taxpayer_document_requests (tenant_id);
CREATE INDEX taxpayer_doc_requests_owner_idx ON jawn_vita_efile_diy.taxpayer_document_requests (tenant_id, taxpayer_user_id);
CREATE INDEX taxpayer_doc_requests_status_idx ON jawn_vita_efile_diy.taxpayer_document_requests (tenant_id, status);
ALTER TABLE jawn_vita_efile_diy.taxpayer_tax_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.taxpayer_tax_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.taxpayer_tax_documents
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
ALTER TABLE jawn_vita_efile_diy.taxpayer_document_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.taxpayer_document_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.taxpayer_document_requests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  jawn_vita_efile_diy.taxpayer_tax_documents,
  jawn_vita_efile_diy.taxpayer_document_requests TO jawn_vita_efile_diy_runtime;
DO $$
BEGIN
  EXECUTE 'ALTER TABLE jawn_vita_efile_diy.taxpayer_tax_documents OWNER TO jawn_vita_efile_diy_migrations';
  EXECUTE 'ALTER TABLE jawn_vita_efile_diy.taxpayer_document_requests OWNER TO jawn_vita_efile_diy_migrations';
END $$;
INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0005_taxpayer_documents_requests', 'forward-only-taxpayer-documents-v1')
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0005_taxpayer_documents_requests.sql


-- BEGIN FORMER MIGRATION 0006_mef_acknowledgements.sql
-- Federal IRS MeF acknowledgement lifecycle. This product has no local/state
-- transmission authority; these columns are intentionally scoped to federal MeF.
ALTER TABLE jawn_vita_efile_diy.efile_transmissions
  ADD COLUMN IF NOT EXISTS rejection_details jsonb,
  ADD COLUMN IF NOT EXISTS acknowledgement_id text,
  ADD COLUMN IF NOT EXISTS acknowledgement_status varchar(32),
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamp;

CREATE UNIQUE INDEX IF NOT EXISTS efile_tx_ack_id_idx
  ON jawn_vita_efile_diy.efile_transmissions (acknowledgement_id)
  WHERE acknowledgement_id IS NOT NULL;

INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0006_mef_acknowledgements', 'forward-only-mef-acknowledgements-v1')
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0006_mef_acknowledgements.sql


-- BEGIN FORMER MIGRATION 0007_taxpayer_document_fulfillment_integrity.sql
-- Forward-only integrity for atomic taxpayer request fulfillment.
-- The composite key prevents a request from linking a document owned by
-- another taxpayer or tenant.
CREATE UNIQUE INDEX taxpayer_docs_tenant_owner_id_idx
  ON jawn_vita_efile_diy.taxpayer_tax_documents (tenant_id, taxpayer_user_id, id);

ALTER TABLE jawn_vita_efile_diy.taxpayer_document_requests
  ADD CONSTRAINT taxpayer_doc_requests_fulfilled_document_fk
  FOREIGN KEY (tenant_id, taxpayer_user_id, fulfilled_by_document_id)
  REFERENCES jawn_vita_efile_diy.taxpayer_tax_documents
    (tenant_id, taxpayer_user_id, id);

INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0007_taxpayer_document_fulfillment_integrity', 'forward-only-taxpayer-document-fulfillment-v1')
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0007_taxpayer_document_fulfillment_integrity.sql


-- BEGIN FORMER MIGRATION 0008_taxpayer_document_review_required.sql
-- Automated extraction is intentionally unavailable in the standalone VITA
-- product. Persist that fact as an actionable manual-review state rather than
-- an unimplemented/exception state.
ALTER TABLE jawn_vita_efile_diy.taxpayer_tax_documents
  DROP CONSTRAINT taxpayer_tax_documents_extraction;

UPDATE jawn_vita_efile_diy.taxpayer_tax_documents
SET extraction_status = 'review_required'
WHERE extraction_status = 'unavailable';

ALTER TABLE jawn_vita_efile_diy.taxpayer_tax_documents
  ALTER COLUMN extraction_status SET DEFAULT 'review_required';

ALTER TABLE jawn_vita_efile_diy.taxpayer_tax_documents
  ADD CONSTRAINT taxpayer_tax_documents_extraction
  CHECK (extraction_status IN ('review_required', 'completed', 'failed'));

INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0008_taxpayer_document_review_required', 'forward-only-taxpayer-document-review-required-v1')
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0008_taxpayer_document_review_required.sql


-- BEGIN FORMER MIGRATION 0009_governed_authority_onboarding.sql
-- Governed tenant authority onboarding.
-- A registrar appointment is the authority record; an invitation is only a
-- one-time activation credential. Neither contains FTI or a recoverable token.
ALTER TABLE jawn_vita_efile_diy.users
  ADD COLUMN IF NOT EXISTS mfa_enrolled_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_authority_appointments (
  id TEXT PRIMARY KEY,
  tenant_id VARCHAR(128) NOT NULL,
  username VARCHAR(255) NOT NULL,
  approval_reference VARCHAR(255) NOT NULL,
  approval_digest VARCHAR(128) NOT NULL UNIQUE,
  appointed_by VARCHAR(255) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'issued',
  expires_at TIMESTAMP NOT NULL,
  activated_at TIMESTAMP,
  activated_user_id TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_authority_invitations (
  id TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL,
  tenant_id VARCHAR(128) NOT NULL,
  token_digest VARCHAR(128) NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vita_authority_appointments_tenant_status_idx
  ON jawn_vita_efile_diy.vita_authority_appointments (tenant_id, status);
CREATE INDEX IF NOT EXISTS vita_authority_invitations_tenant_idx
  ON jawn_vita_efile_diy.vita_authority_invitations (tenant_id);

ALTER TABLE jawn_vita_efile_diy.vita_authority_appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.vita_authority_appointments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.vita_authority_appointments;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.vita_authority_appointments
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE jawn_vita_efile_diy.vita_authority_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.vita_authority_invitations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.vita_authority_invitations;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.vita_authority_invitations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
-- The opaque invitation digest is the only locator before tenant context is
-- known. This policy exposes no plaintext token or FTI and is limited to the
-- short authentication bootstrap transaction.
CREATE POLICY vita_authority_invitation_locator
  ON jawn_vita_efile_diy.vita_authority_invitations FOR SELECT
  USING (current_setting('app.auth_bootstrap', true) = '1');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  jawn_vita_efile_diy.vita_authority_appointments,
  jawn_vita_efile_diy.vita_authority_invitations
  TO jawn_vita_efile_diy_runtime;

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tenant_id VARCHAR(128) NOT NULL,
  credential_id VARCHAR(512) NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  last_used_at TIMESTAMP
);
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_webauthn_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tenant_id VARCHAR(128) NOT NULL,
  challenge VARCHAR(512) NOT NULL,
  purpose VARCHAR(32) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vita_webauthn_user_idx
  ON jawn_vita_efile_diy.vita_webauthn_credentials (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS vita_webauthn_challenge_active_idx
  ON jawn_vita_efile_diy.vita_webauthn_challenges (tenant_id, user_id, purpose);

ALTER TABLE jawn_vita_efile_diy.vita_webauthn_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.vita_webauthn_credentials FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.vita_webauthn_credentials;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.vita_webauthn_credentials
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
ALTER TABLE jawn_vita_efile_diy.vita_webauthn_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.vita_webauthn_challenges FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.vita_webauthn_challenges;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.vita_webauthn_challenges
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  jawn_vita_efile_diy.vita_webauthn_credentials,
  jawn_vita_efile_diy.vita_webauthn_challenges
  TO jawn_vita_efile_diy_runtime;
-- END FORMER MIGRATION 0009_governed_authority_onboarding.sql


-- BEGIN FORMER MIGRATION 0009_persisted_upload_capabilities.sql
-- Persist upload capabilities so they are single-use across processes/restarts.
CREATE TABLE jawn_vita_efile_diy.issued_upload_capabilities (
  nonce varchar(64) PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  user_id text NOT NULL,
  object_path text NOT NULL,
  name text NOT NULL,
  size integer NOT NULL CHECK (size >= 0),
  content_type varchar(128) NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX issued_upload_capabilities_tenant_path_idx
  ON jawn_vita_efile_diy.issued_upload_capabilities (tenant_id, object_path);
ALTER TABLE jawn_vita_efile_diy.issued_upload_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.issued_upload_capabilities FORCE ROW LEVEL SECURITY;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.issued_upload_capabilities
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT, UPDATE ON TABLE
  jawn_vita_efile_diy.issued_upload_capabilities TO jawn_vita_efile_diy_runtime;
ALTER TABLE jawn_vita_efile_diy.issued_upload_capabilities
  OWNER TO jawn_vita_efile_diy_migrations;
INSERT INTO jawn_vita_efile_diy.migration_history (migration_id, checksum)
VALUES ('0009_persisted_upload_capabilities', 'forward-only-persisted-upload-capabilities-v1')
ON CONFLICT (migration_id) DO NOTHING;
-- END FORMER MIGRATION 0009_persisted_upload_capabilities.sql


-- BEGIN FORMER MIGRATION 0010_tax_screener_authority.sql
-- VITA-owned, effective-dated tax-domain authority publication.
-- This does not contain SNAP, Medicaid, CHIP, LIHEAP, or SSI authority.
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.tax_screener_authority_publications (
  id TEXT PRIMARY KEY,
  tenant_id VARCHAR(128) NOT NULL,
  contract_version VARCHAR(128) NOT NULL,
  tax_year INTEGER NOT NULL,
  status VARCHAR(24) NOT NULL,
  effective_from TIMESTAMP NOT NULL,
  effective_to TIMESTAMP,
  authority_revision VARCHAR(255) NOT NULL,
  authority_digest VARCHAR(256) NOT NULL,
  source_locator VARCHAR(500) NOT NULL,
  source_revision VARCHAR(255) NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tax_screener_authority_tenant_year_status_idx
  ON jawn_vita_efile_diy.tax_screener_authority_publications (tenant_id, tax_year, status);
CREATE INDEX IF NOT EXISTS tax_screener_authority_effective_idx
  ON jawn_vita_efile_diy.tax_screener_authority_publications (tax_year, effective_from, effective_to);

ALTER TABLE jawn_vita_efile_diy.tax_screener_authority_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.tax_screener_authority_publications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tax_screener_authority_tenant_isolation
  ON jawn_vita_efile_diy.tax_screener_authority_publications;
CREATE POLICY tax_screener_authority_tenant_isolation
  ON jawn_vita_efile_diy.tax_screener_authority_publications
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
-- END FORMER MIGRATION 0010_tax_screener_authority.sql


-- BEGIN FORMER MIGRATION 0011_benefits_consent_artifact.sql
ALTER TABLE jawn_vita_efile_diy.consent_records
  ALTER COLUMN form_version TYPE varchar(128);
-- END FORMER MIGRATION 0011_benefits_consent_artifact.sql
