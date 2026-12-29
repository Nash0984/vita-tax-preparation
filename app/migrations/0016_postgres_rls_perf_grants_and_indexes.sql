-- Harden grants, wrap RLS current_setting() calls in initPlans, deduplicate and
-- enforce single ero_attestations row per (tenant_id, return_id), and add
-- missing foreign-key, session, tenant-leading, and seasonal-purge indexes.
--
-- compat-ok: Enforce single attestation per tenant/return via unique index after deduplication and revoke unused mutation privileges on append-only post_filing_case_events

-- 1. Least-privilege grants and trigger search_path hardening.
GRANT SELECT ON jawn_vita_efile_diy.tax_screener_authority_publications
  TO jawn_vita_efile_diy_runtime;

REVOKE UPDATE, DELETE, TRUNCATE ON jawn_vita_efile_diy.post_filing_case_events
  FROM jawn_vita_efile_diy_runtime;

ALTER FUNCTION jawn_vita_efile_diy.reject_case_event_mutation()
  SET search_path = pg_catalog;

-- 2. Wrap current_setting(...) in (SELECT ...) so PostgreSQL caches GUC reads
--    as an initPlan per statement rather than re-evaluating per row.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users',
    'vita_intake_sessions',
    'federal_tax_returns',
    'maryland_tax_returns',
    'efile_transmissions',
    'consent_records',
    'signature_records',
    'ero_attestations',
    'audit_logs',
    'fti_access_logs',
    'documents',
    'vita_sponsors',
    'vita_sites',
    'volunteer_certifications',
    'volunteer_site_assignments',
    'vita_site_hours',
    'taxpayer_tax_documents',
    'taxpayer_document_requests',
    'vita_authority_appointments',
    'vita_authority_invitations',
    'vita_webauthn_credentials',
    'vita_webauthn_challenges',
    'issued_upload_capabilities',
    'form8879_signature_requests',
    'form8879_ceremonies',
    'vita_ssn_blind_index',
    'vita_carryforward_lookups',
    'pa_tax_returns',
    'return_client_answers'
  ]
  LOOP
    EXECUTE format(
      'ALTER POLICY vita_tenant_isolation ON jawn_vita_efile_diy.%I '
      'USING (tenant_id = (SELECT NULLIF(current_setting(''app.tenant_id'', true), ''''))) '
      'WITH CHECK (tenant_id = (SELECT NULLIF(current_setting(''app.tenant_id'', true), '''')))',
      t
    );
  END LOOP;

  FOREACH t IN ARRAY ARRAY[
    'post_filing_cases',
    'post_filing_case_events',
    'operational_evidence'
  ]
  LOOP
    EXECUTE format(
      'ALTER POLICY post_filing_tenant ON jawn_vita_efile_diy.%I '
      'USING (tenant_id = (SELECT NULLIF(current_setting(''app.tenant_id'', true), ''''))) '
      'WITH CHECK (tenant_id = (SELECT NULLIF(current_setting(''app.tenant_id'', true), '''')))',
      t
    );
  END LOOP;
END $$;

ALTER POLICY vita_tenant_isolation ON jawn_vita_efile_diy.document_chunks
  USING (
    EXISTS (
      SELECT 1
        FROM jawn_vita_efile_diy.documents d
       WHERE d.id = document_id
         AND d.tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
        FROM jawn_vita_efile_diy.documents d
       WHERE d.id = document_id
         AND d.tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
  );

ALTER POLICY tax_screener_authority_tenant_isolation
  ON jawn_vita_efile_diy.tax_screener_authority_publications
  USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
  WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

ALTER POLICY vita_auth_bootstrap ON jawn_vita_efile_diy.users
  USING ((SELECT current_setting('app.auth_bootstrap', true)) = '1');

ALTER POLICY vita_authority_invitation_locator
  ON jawn_vita_efile_diy.vita_authority_invitations
  USING ((SELECT current_setting('app.auth_bootstrap', true)) = '1');

ALTER POLICY vita_audit_read ON jawn_vita_efile_diy.audit_event
  USING ((SELECT current_setting('app.product_id', true)) = 'jawn_vita_efile_diy');

ALTER POLICY vita_product_settings ON jawn_vita_efile_diy.product_settings
  USING ((SELECT current_setting('app.product_id', true)) = 'jawn_vita_efile_diy')
  WITH CHECK ((SELECT current_setting('app.product_id', true)) = 'jawn_vita_efile_diy');

-- 3. Deduplicate any pre-existing duplicate (tenant_id, return_id) rows in
--    ero_attestations inside the migration transaction before creating the
--    unique index that backs atomic onConflictDoUpdate.
ALTER TABLE jawn_vita_efile_diy.ero_attestations NO FORCE ROW LEVEL SECURITY;
DELETE FROM jawn_vita_efile_diy.ero_attestations a
 WHERE a.id IN (
   SELECT id
     FROM (
       SELECT id,
              row_number() OVER (
                PARTITION BY tenant_id, return_id
                ORDER BY attested_at DESC NULLS LAST, created_at DESC, id DESC
              ) AS rn
         FROM jawn_vita_efile_diy.ero_attestations
     ) ranked
    WHERE ranked.rn > 1
 );
ALTER TABLE jawn_vita_efile_diy.ero_attestations FORCE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS ero_attestations_tenant_return_uidx
  ON jawn_vita_efile_diy.ero_attestations (tenant_id, return_id);

-- 4. Missing session, foreign-key, tenant-leading, and seasonal-purge indexes.
--    Note: migrate.ts wraps each migration in a transaction, so CONCURRENTLY
--    cannot be used here.
CREATE INDEX IF NOT EXISTS "IDX_session_expire"
  ON jawn_vita_efile_diy.session (expire);

CREATE INDEX IF NOT EXISTS form8879_ceremonies_tenant_return_idx
  ON jawn_vita_efile_diy.form8879_ceremonies (tenant_id, federal_return_id);
CREATE INDEX IF NOT EXISTS form8879_ceremonies_tenant_taxpayer_req_idx
  ON jawn_vita_efile_diy.form8879_ceremonies (tenant_id, taxpayer_signature_request_id)
  WHERE taxpayer_signature_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS form8879_ceremonies_tenant_spouse_req_idx
  ON jawn_vita_efile_diy.form8879_ceremonies (tenant_id, spouse_signature_request_id)
  WHERE spouse_signature_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS form8879_ceremonies_tenant_retain_idx
  ON jawn_vita_efile_diy.form8879_ceremonies (tenant_id, retain_until);

CREATE INDEX IF NOT EXISTS form8879_sig_tenant_return_idx
  ON jawn_vita_efile_diy.form8879_signature_requests (tenant_id, federal_return_id);
CREATE INDEX IF NOT EXISTS form8879_sig_tenant_retain_idx
  ON jawn_vita_efile_diy.form8879_signature_requests (tenant_id, retain_until);

CREATE INDEX IF NOT EXISTS volunteer_certifications_tenant_volunteer_idx
  ON jawn_vita_efile_diy.volunteer_certifications (tenant_id, volunteer_user_id);
CREATE INDEX IF NOT EXISTS volunteer_assignments_tenant_site_status_idx
  ON jawn_vita_efile_diy.volunteer_site_assignments (tenant_id, site_id, status);
CREATE INDEX IF NOT EXISTS volunteer_assignments_tenant_volunteer_status_idx
  ON jawn_vita_efile_diy.volunteer_site_assignments (tenant_id, volunteer_user_id, status);
CREATE INDEX IF NOT EXISTS vita_site_hours_tenant_site_idx
  ON jawn_vita_efile_diy.vita_site_hours (tenant_id, site_id);

CREATE INDEX IF NOT EXISTS post_filing_cases_tenant_return_idx
  ON jawn_vita_efile_diy.post_filing_cases (tenant_id, federal_return_id)
  WHERE federal_return_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS post_filing_cases_tenant_status_updated_idx
  ON jawn_vita_efile_diy.post_filing_cases (tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS post_filing_cases_tenant_assignee_idx
  ON jawn_vita_efile_diy.post_filing_cases (tenant_id, assigned_to_user_id)
  WHERE assigned_to_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS post_filing_cases_tenant_creator_idx
  ON jawn_vita_efile_diy.post_filing_cases (tenant_id, created_by_user_id);
CREATE INDEX IF NOT EXISTS post_filing_case_events_tenant_actor_idx
  ON jawn_vita_efile_diy.post_filing_case_events (tenant_id, actor_user_id);
CREATE INDEX IF NOT EXISTS operational_evidence_tenant_creator_idx
  ON jawn_vita_efile_diy.operational_evidence (tenant_id, created_by_user_id);

CREATE INDEX IF NOT EXISTS taxpayer_doc_requests_tenant_owner_created_idx
  ON jawn_vita_efile_diy.taxpayer_document_requests (tenant_id, taxpayer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS taxpayer_doc_requests_tenant_fulfilled_doc_idx
  ON jawn_vita_efile_diy.taxpayer_document_requests (tenant_id, fulfilled_by_document_id)
  WHERE fulfilled_by_document_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS taxpayer_docs_tenant_owner_created_idx
  ON jawn_vita_efile_diy.taxpayer_tax_documents (tenant_id, taxpayer_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS md_returns_tenant_federal_idx
  ON jawn_vita_efile_diy.maryland_tax_returns (tenant_id, federal_return_id);
CREATE INDEX IF NOT EXISTS pa_returns_tenant_federal_idx
  ON jawn_vita_efile_diy.pa_tax_returns (tenant_id, federal_return_id);
CREATE INDEX IF NOT EXISTS pa_returns_tenant_retain_idx
  ON jawn_vita_efile_diy.pa_tax_returns (tenant_id, retain_until);

CREATE INDEX IF NOT EXISTS efile_tx_tenant_return_created_idx
  ON jawn_vita_efile_diy.efile_transmissions (tenant_id, return_id, created_at DESC);
CREATE INDEX IF NOT EXISTS efile_tx_tenant_status_idx
  ON jawn_vita_efile_diy.efile_transmissions (tenant_id, status);

CREATE INDEX IF NOT EXISTS fed_returns_tenant_taxpayer_idx
  ON jawn_vita_efile_diy.federal_tax_returns (tenant_id, taxpayer_user_id);
CREATE INDEX IF NOT EXISTS fed_returns_tenant_status_updated_idx
  ON jawn_vita_efile_diy.federal_tax_returns (tenant_id, efile_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS fed_returns_tenant_retry_idx
  ON jawn_vita_efile_diy.federal_tax_returns (tenant_id, efile_status, next_retry_at)
  WHERE next_retry_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS consent_records_tenant_return_idx
  ON jawn_vita_efile_diy.consent_records (tenant_id, return_id);
CREATE INDEX IF NOT EXISTS consent_records_tenant_user_idx
  ON jawn_vita_efile_diy.consent_records (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS signature_records_tenant_return_idx
  ON jawn_vita_efile_diy.signature_records (tenant_id, return_id);
CREATE INDEX IF NOT EXISTS ero_attestations_tenant_unreviewed_idx
  ON jawn_vita_efile_diy.ero_attestations (tenant_id, return_id)
  WHERE reviewed_at IS NULL;

CREATE INDEX IF NOT EXISTS return_client_answers_tenant_return_idx
  ON jawn_vita_efile_diy.return_client_answers (tenant_id, federal_return_id);
CREATE INDEX IF NOT EXISTS return_client_answers_tenant_retain_idx
  ON jawn_vita_efile_diy.return_client_answers (tenant_id, retain_until);

CREATE INDEX IF NOT EXISTS ssn_blind_index_tenant_retain_idx
  ON jawn_vita_efile_diy.vita_ssn_blind_index (tenant_id, retain_until);
CREATE INDEX IF NOT EXISTS carryforward_lookups_tenant_actor_looked_desc_idx
  ON jawn_vita_efile_diy.vita_carryforward_lookups (tenant_id, actor_user_id, looked_up_at DESC);
CREATE INDEX IF NOT EXISTS carryforward_lookups_tenant_retain_idx
  ON jawn_vita_efile_diy.vita_carryforward_lookups (tenant_id, retain_until);

CREATE INDEX IF NOT EXISTS vita_intake_tenant_taxpayer_idx
  ON jawn_vita_efile_diy.vita_intake_sessions (tenant_id, taxpayer_user_id);
CREATE INDEX IF NOT EXISTS vita_intake_tenant_workflow_created_idx
  ON jawn_vita_efile_diy.vita_intake_sessions (tenant_id, workflow_state, created_at DESC);
CREATE INDEX IF NOT EXISTS vita_intake_tenant_purge_eligible_idx
  ON jawn_vita_efile_diy.vita_intake_sessions (tenant_id, purge_eligible_at)
  WHERE purge_eligible_at IS NOT NULL AND purged_at IS NULL;

CREATE INDEX IF NOT EXISTS vita_sites_tenant_sponsor_idx
  ON jawn_vita_efile_diy.vita_sites (tenant_id, sponsor_id);
CREATE INDEX IF NOT EXISTS users_tenant_role_active_idx
  ON jawn_vita_efile_diy.users (tenant_id, role, active);
CREATE INDEX IF NOT EXISTS vita_authority_invitations_tenant_appt_idx
  ON jawn_vita_efile_diy.vita_authority_invitations (tenant_id, appointment_id);
CREATE INDEX IF NOT EXISTS tax_screener_authority_tenant_year_idx
  ON jawn_vita_efile_diy.tax_screener_authority_publications (tenant_id, tax_year);
