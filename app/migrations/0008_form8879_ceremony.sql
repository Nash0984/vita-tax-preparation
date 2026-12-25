-- Form 8879 e-signature ceremony: taxpayer signature requests and the ERO PIN.
--
-- A separate pair of tables from ero_attestations, which stays unchanged. That
-- table is audit evidence of the preparer and reviewer. The ceremony holds a
-- taxpayer signature bound to exact return content and a self-selected ERO PIN
-- (IRS Pub 1345 section 4.2.2), a different model with a different life.
--
-- The PIN is stored only as an authenticated-encryption envelope (jsonb). The
-- key is never in the database. Both tables carry retain_until, the end of the
-- site's filing season, so the seasonal deletion job can remove them with the
-- return data. Tenant isolation uses the same row-level security policy as the
-- other tenant tables.

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.form8879_signature_requests (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  federal_return_id text NOT NULL,
  document_id text NOT NULL,
  document_type text NOT NULL,
  -- SHA-256 of the exact return snapshot the taxpayer was shown.
  document_hash text NOT NULL,
  signer_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL,
  signed_at timestamptz,
  typed_name text,
  consent_text text,
  consent_accepted boolean,
  -- HMAC over id, hash, signer, time and typed name, so an edited row fails verification.
  signature_mac text,
  voided_reason text,
  voided_by text,
  retain_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT form8879_sig_status_known
    CHECK (status IN ('pending', 'viewed', 'signed', 'expired', 'voided')),
  CONSTRAINT form8879_sig_hash_shape CHECK (document_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT form8879_sig_signed_complete
    CHECK (
      status <> 'signed'
      OR (signed_at IS NOT NULL
          AND btrim(coalesce(typed_name, '')) <> ''
          AND consent_accepted IS TRUE
          AND signature_mac IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS form8879_sig_return_idx
  ON jawn_vita_efile_diy.form8879_signature_requests (federal_return_id);
CREATE INDEX IF NOT EXISTS form8879_sig_retain_idx
  ON jawn_vita_efile_diy.form8879_signature_requests (retain_until);

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.form8879_ceremonies (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  federal_return_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending_taxpayer',
  taxpayer_signature_request_id text
    REFERENCES jawn_vita_efile_diy.form8879_signature_requests (id),
  taxpayer_signed_at timestamptz,
  taxpayer_typed_name text,
  -- AES-256-GCM envelope. Never the PIN itself.
  ero_pin_encrypted jsonb,
  preparer_attestation boolean NOT NULL DEFAULT false,
  preparer_user_id text,
  preparer_name text,
  attested_at timestamptz,
  retain_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT form8879_ceremony_one_per_return UNIQUE (federal_return_id),
  CONSTRAINT form8879_ceremony_status_known
    CHECK (status IN ('pending_taxpayer', 'pending_ero', 'complete')),
  -- A complete ceremony names the ERO, holds an encrypted PIN and a time.
  CONSTRAINT form8879_ceremony_complete_evidence
    CHECK (
      status <> 'complete'
      OR (preparer_attestation IS TRUE
          AND btrim(coalesce(preparer_user_id, '')) <> ''
          AND btrim(coalesce(preparer_name, '')) <> ''
          AND ero_pin_encrypted IS NOT NULL
          AND attested_at IS NOT NULL)
    ),
  CONSTRAINT form8879_ceremony_no_pin_before_complete
    CHECK (status = 'complete' OR ero_pin_encrypted IS NULL)
);

CREATE INDEX IF NOT EXISTS form8879_ceremony_retain_idx
  ON jawn_vita_efile_diy.form8879_ceremonies (retain_until);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['form8879_signature_requests', 'form8879_ceremonies']
  LOOP
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I OWNER TO jawn_vita_efile_diy_migrations', t);
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE jawn_vita_efile_diy.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.%I', t);
    EXECUTE format(
      'CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      t);
    EXECUTE format('REVOKE ALL ON jawn_vita_efile_diy.%I FROM PUBLIC', t);
    -- DELETE is for the seasonal retention purge only.
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON jawn_vita_efile_diy.%I TO jawn_vita_efile_diy_runtime', t);
  END LOOP;
END $$;
