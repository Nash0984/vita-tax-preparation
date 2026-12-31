-- One-time invitations an administrator issues so volunteers and taxpayers can
-- create their own accounts. Only the SHA-256 digest of the token is stored.
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_account_invitations (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  username varchar(255) NOT NULL,
  role varchar(40) NOT NULL,
  token_digest varchar(128) NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  consumed_at timestamptz,
  invited_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vita_account_invitations_role_known CHECK (
    role IN ('taxpayer', 'vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator')
  )
);

CREATE INDEX IF NOT EXISTS vita_account_invitations_tenant_username_idx
  ON jawn_vita_efile_diy.vita_account_invitations (tenant_id, username);

ALTER TABLE jawn_vita_efile_diy.vita_account_invitations OWNER TO jawn_vita_efile_diy_migrations;
ALTER TABLE jawn_vita_efile_diy.vita_account_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.vita_account_invitations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.vita_account_invitations;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.vita_account_invitations
  USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
  WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));
-- The token digest is the only locator before the tenant is known. Read only,
-- and only inside the short authentication bootstrap transaction.
DROP POLICY IF EXISTS vita_account_invitation_locator ON jawn_vita_efile_diy.vita_account_invitations;
CREATE POLICY vita_account_invitation_locator
  ON jawn_vita_efile_diy.vita_account_invitations FOR SELECT
  USING ((SELECT current_setting('app.auth_bootstrap', true)) = '1');

REVOKE ALL ON jawn_vita_efile_diy.vita_account_invitations FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON jawn_vita_efile_diy.vita_account_invitations TO jawn_vita_efile_diy_runtime;
