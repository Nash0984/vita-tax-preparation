-- A tenant must be assigned by validated application context, never by a
-- database-side default. This changes column defaults only; existing row values
-- (including legacy tenant identifiers) are intentionally untouched.
DO $$
DECLARE
  tenant_column record;
BEGIN
  FOR tenant_column IN
    SELECT c.table_schema, c.table_name
    FROM information_schema.columns AS c
    JOIN information_schema.tables AS t
      ON t.table_schema = c.table_schema
      AND t.table_name = c.table_name
    WHERE c.table_schema = 'jawn_vita_efile_diy'
      AND t.table_type = 'BASE TABLE'
      AND c.column_name = 'tenant_id'
      AND c.column_default IS NOT NULL
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ALTER COLUMN tenant_id DROP DEFAULT',
      tenant_column.table_schema,
      tenant_column.table_name
    );
  END LOOP;
END $$;