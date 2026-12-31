-- Client status notifications (closed template keys, zero free-text PII/FTI)
-- and DIY online self-select PIN envelopes (AES-256-GCM ciphertext only).
--
-- compat-ok: Add additive vita_client_notifications and diy_self_select_pins tables with tenant RLS and metadata check constraints

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_client_notifications (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  recipient_user_id text NOT NULL,
  intake_session_id text,
  return_id text,
  template_key varchar(64) NOT NULL,
  channel varchar(24) NOT NULL DEFAULT 'in_app',
  locale varchar(8) NOT NULL DEFAULT 'en',
  delivery_status varchar(24) NOT NULL DEFAULT 'recorded',
  created_by_user_id text,
  read_at timestamptz,
  delivered_at timestamptz,
  retain_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vita_client_notifications_template_key_check CHECK (
    template_key IN (
      'intake_received',
      'documents_requested',
      'ready_for_review',
      'ready_to_sign',
      'return_queued',
      'return_accepted',
      'return_rejected_action_needed',
      'benefits_referral_ready'
    )
  ),
  CONSTRAINT vita_client_notifications_channel_check CHECK (
    channel IN ('in_app', 'email_webhook', 'sms_webhook')
  ),
  CONSTRAINT vita_client_notifications_locale_check CHECK (
    locale IN ('en', 'es')
  ),
  CONSTRAINT vita_client_notifications_delivery_status_check CHECK (
    delivery_status IN ('recorded', 'delivered', 'skipped_unconfigured', 'failed')
  )
);

CREATE INDEX IF NOT EXISTS vita_client_notifications_recipient_created_idx
  ON jawn_vita_efile_diy.vita_client_notifications (tenant_id, recipient_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS vita_client_notifications_retain_until_idx
  ON jawn_vita_efile_diy.vita_client_notifications (tenant_id, retain_until);

ALTER TABLE jawn_vita_efile_diy.vita_client_notifications OWNER TO jawn_vita_efile_diy_migrations;
ALTER TABLE jawn_vita_efile_diy.vita_client_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.vita_client_notifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.vita_client_notifications;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.vita_client_notifications
  USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
  WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON jawn_vita_efile_diy.vita_client_notifications FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON jawn_vita_efile_diy.vita_client_notifications TO jawn_vita_efile_diy_runtime;

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.diy_self_select_pins (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  return_id text NOT NULL,
  signer_role varchar(16) NOT NULL,
  signer_user_id text NOT NULL,
  document_hash varchar(64) NOT NULL,
  pin_ciphertext jsonb NOT NULL,
  birth_date varchar(10) NOT NULL,
  prior_year_agi_cents integer NOT NULL DEFAULT 0,
  signed_at timestamptz NOT NULL DEFAULT now(),
  retain_until timestamptz NOT NULL,
  CONSTRAINT diy_self_select_pins_signer_role_check CHECK (
    signer_role IN ('taxpayer', 'spouse')
  ),
  CONSTRAINT diy_self_select_pins_document_hash_check CHECK (
    document_hash ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT diy_self_select_pins_prior_agi_check CHECK (
    prior_year_agi_cents >= 0
  ),
  CONSTRAINT diy_self_select_pins_birth_date_check CHECK (
    birth_date ~ '^\d{4}-\d{2}-\d{2}$'
  ),
  CONSTRAINT diy_self_select_pins_tenant_return_role_unique UNIQUE (tenant_id, return_id, signer_role)
);

CREATE INDEX IF NOT EXISTS diy_self_select_pins_retain_until_idx
  ON jawn_vita_efile_diy.diy_self_select_pins (tenant_id, retain_until);

ALTER TABLE jawn_vita_efile_diy.diy_self_select_pins OWNER TO jawn_vita_efile_diy_migrations;
ALTER TABLE jawn_vita_efile_diy.diy_self_select_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.diy_self_select_pins FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.diy_self_select_pins;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.diy_self_select_pins
  USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
  WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON jawn_vita_efile_diy.diy_self_select_pins FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON jawn_vita_efile_diy.diy_self_select_pins TO jawn_vita_efile_diy_runtime;
