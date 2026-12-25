-- Owner-editable settings for the whole VITA e-file product.
--
-- First setting: password_minimum_length, the fewest characters a new or
-- changed password may have. It is product-wide because a password rule is not
-- tenant data, so the table has no tenant_id. The runtime reads and writes it
-- only inside a transaction that sets app.product_id to this product.
--
-- The CHECK constraint repeats the application range (whole number, 6 to 64),
-- so a bad write cannot store a value below the 6 character floor.
-- No row means the application default of 8 applies.

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.product_settings (
  setting_key text PRIMARY KEY,
  setting_value jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_settings_known_key
    CHECK (setting_key IN ('password_minimum_length')),
  CONSTRAINT product_settings_password_minimum_length_range
    CHECK (
      setting_key <> 'password_minimum_length'
      OR CASE
        WHEN jsonb_typeof(setting_value) = 'number' THEN
          (setting_value #>> '{}')::numeric BETWEEN 6 AND 64
          AND (setting_value #>> '{}')::numeric = trunc((setting_value #>> '{}')::numeric)
        ELSE false
      END
    )
);

ALTER TABLE jawn_vita_efile_diy.product_settings OWNER TO jawn_vita_efile_diy_migrations;
ALTER TABLE jawn_vita_efile_diy.product_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.product_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_product_settings ON jawn_vita_efile_diy.product_settings;
CREATE POLICY vita_product_settings ON jawn_vita_efile_diy.product_settings
  USING (current_setting('app.product_id', true) = 'jawn_vita_efile_diy')
  WITH CHECK (current_setting('app.product_id', true) = 'jawn_vita_efile_diy');
REVOKE ALL ON jawn_vita_efile_diy.product_settings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON jawn_vita_efile_diy.product_settings TO jawn_vita_efile_diy_runtime;
