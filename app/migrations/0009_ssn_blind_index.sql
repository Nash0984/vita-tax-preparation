-- Returning-client carryforward: SSN blind index and lookup log.
--
-- The index is a keyed HMAC-SHA-256 of the 9 SSN digits, with a per-tenant key
-- derived from a master key that lives in the key service, never here. The SSN
-- itself is not stored. key_id names the master key version so keys can rotate.
-- Both tables carry retain_until, the end of the site's filing season, so the
-- seasonal deletion job removes them with the return data. Tenant isolation
-- uses the same row-level security policy as the other tenant tables.

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_ssn_blind_index (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  intake_session_id text NOT NULL
    REFERENCES jawn_vita_efile_diy.vita_intake_sessions (id) ON DELETE CASCADE,
  tax_year integer NOT NULL,
  key_id text NOT NULL,
  blind_index text NOT NULL,
  retain_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ssn_blind_index_one_per_session UNIQUE (intake_session_id),
  CONSTRAINT ssn_blind_index_shape CHECK (blind_index ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ssn_blind_index_key_id_present CHECK (btrim(key_id) <> ''),
  CONSTRAINT ssn_blind_index_year_range CHECK (tax_year BETWEEN 2000 AND 2100)
);

CREATE INDEX IF NOT EXISTS ssn_blind_index_lookup_idx
  ON jawn_vita_efile_diy.vita_ssn_blind_index (tenant_id, tax_year, key_id, blind_index);
CREATE INDEX IF NOT EXISTS ssn_blind_index_retain_idx
  ON jawn_vita_efile_diy.vita_ssn_blind_index (retain_until);

-- One row per lookup, match or not. Used to rate-limit lookups so the index
-- cannot be used as an oracle for guessed SSNs, and to allow the prior-year
-- read only after a match. It never holds an SSN or an index value.
CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_carryforward_lookups (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  actor_user_id text NOT NULL,
  tax_year integer NOT NULL,
  matched_session_id text,
  looked_up_at timestamptz NOT NULL DEFAULT now(),
  retain_until timestamptz NOT NULL,
  CONSTRAINT carryforward_lookup_actor_present CHECK (btrim(actor_user_id) <> '')
);

CREATE INDEX IF NOT EXISTS carryforward_lookup_actor_idx
  ON jawn_vita_efile_diy.vita_carryforward_lookups (tenant_id, actor_user_id, looked_up_at);
CREATE INDEX IF NOT EXISTS carryforward_lookup_retain_idx
  ON jawn_vita_efile_diy.vita_carryforward_lookups (retain_until);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vita_ssn_blind_index', 'vita_carryforward_lookups']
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
