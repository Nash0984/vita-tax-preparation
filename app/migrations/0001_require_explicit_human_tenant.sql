-- Human identities and tax records must arrive with an explicit VITA tenant.
-- Existing row values are intentionally untouched.
ALTER TABLE jawn_vita_efile_diy.users
  ALTER COLUMN tenant_id DROP DEFAULT;

ALTER TABLE jawn_vita_efile_diy.vita_intake_sessions
  ALTER COLUMN tenant_id DROP DEFAULT;

ALTER TABLE jawn_vita_efile_diy.federal_tax_returns
  ALTER COLUMN tenant_id DROP DEFAULT;