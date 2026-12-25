-- Pennsylvania PA-40 return record.
--
-- One row per federal return and tax year. It holds the Pennsylvania input the
-- staff entered and the result of the PA-40 calculation at the time it was
-- saved. It is a draft record: nothing here is transmitted to the state or the
-- IRS. Tenant isolation uses the same row-level security policy as the other
-- tenant tables. retain_until is the end of the year after creation, like the
-- other filing records, so the seasonal deletion job can remove it with them.

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.pa_tax_returns (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  federal_return_id text NOT NULL,
  tax_year integer NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  -- The staff input, as validated by the estimate schema.
  pa_input jsonb NOT NULL,
  -- The PA-40 and Philadelphia result computed from pa_input and the dated parameters.
  pa_result jsonb NOT NULL,
  created_by text NOT NULL,
  retain_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pa_tax_returns_one_per_year UNIQUE (tenant_id, federal_return_id, tax_year),
  CONSTRAINT pa_tax_returns_status_known CHECK (status IN ('draft')),
  CONSTRAINT pa_tax_returns_year_range CHECK (tax_year BETWEEN 2024 AND 2026)
);

CREATE INDEX IF NOT EXISTS pa_tax_returns_federal_idx
  ON jawn_vita_efile_diy.pa_tax_returns (federal_return_id);
CREATE INDEX IF NOT EXISTS pa_tax_returns_retain_idx
  ON jawn_vita_efile_diy.pa_tax_returns (retain_until);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pa_tax_returns']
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
