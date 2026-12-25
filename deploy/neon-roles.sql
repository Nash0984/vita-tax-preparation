-- Database roles for the VITA demo on Neon. Practice data only.
--
-- Run once, in Neon's SQL Editor, with the database jawn_vita_efile_diy
-- selected, signed in as the project's default owner role.
-- Replace the two passwords first. Use letters and digits only, 32 or more
-- characters, a different value for each. Do not commit the edited file.
--
-- Why SQL and not the Neon role form: roles made in the Neon console or API join
-- neon_superuser, which carries BYPASSRLS. The app refuses to start with such a
-- role. Roles made by SQL do not join it.
--
-- Three roles:
--   jawn_vita_efile_diy_migrations  owns the schema, cannot log in
--   jawn_vita_efile_diy_migrate     logs in during a deploy, then acts as the owner
--   jawn_vita_efile_diy_runtime     the web site's login, no schema changes, rows limited by tenant
CREATE ROLE jawn_vita_efile_diy_migrations
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;

CREATE ROLE jawn_vita_efile_diy_migrate
  LOGIN PASSWORD '<MIGRATION_PASSWORD>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;

-- INHERIT TRUE lets the login read the schema it will own, which the runner
-- does on every deploy after the first (checks the ledger table before it
-- switches to the owner role).
GRANT jawn_vita_efile_diy_migrations TO jawn_vita_efile_diy_migrate
  WITH INHERIT TRUE, SET TRUE;

CREATE ROLE jawn_vita_efile_diy_runtime
  LOGIN PASSWORD '<RUNTIME_PASSWORD>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;

GRANT CONNECT, CREATE ON DATABASE jawn_vita_efile_diy TO jawn_vita_efile_diy_migrations;
GRANT CONNECT ON DATABASE jawn_vita_efile_diy TO jawn_vita_efile_diy_migrate;
GRANT CONNECT ON DATABASE jawn_vita_efile_diy TO jawn_vita_efile_diy_runtime;
