# Demo setup: owner steps

> Update 2027-01-01: #146 removed demo mode, the demo sign-in and the practice households. This note stays as the record for `render.yaml`, which stays until the owner decides about the Render copy. The live site runs on Railway (`docs/2026-12-26-railway-demo-settings.md`).

Practice data only. Cost: $0. Time: about 10 minutes, most of it waiting for the first build.

You do 4 steps, all in Render. Nothing is pasted: the site and its free database come from `render.yaml`, and Render passes the database address to the site by itself. No terminal.

## Steps

1. Sign up at https://render.com with the Free plan. Choose GitHub sign-in and allow access to only the `vita-tax-preparation` repository.
2. Choose "New", then "Blueprint", then pick the repository and the `main` branch. Render lists two things: the web service `vita-demo` (Free, Virginia) and the database `vita-demo-db` (Free, Postgres 17, private network only). Choose "Apply". If the Blueprint already exists, open it and choose "Sync" instead.
3. Wait for the first build. It installs, builds, sets up the site's database login, applies the database changes, then starts. The log ends with `VITA e-file server listening`, and the service shows "Live" with its address.
4. Open the address. Expect the sign-in page with a practice card. Choose a role and sign in. A first visit after 15 idle minutes takes about a minute.

If step 3 fails, the log names the cause. Choose "Manual Deploy", then "Deploy latest commit" once the cause is fixed.

## The free database expires

A free Render Postgres database expires 30 days after it is created. The practice data in it is lost at that point, and the site stops working. To start over, delete the expired database in Render, choose "Sync" on the Blueprint (it creates a new free database), then "Manual Deploy" on `vita-demo`. The deploy steps rebuild the database. Re-check https://render.com/docs/free for the current expiry rule.

## What the demo does and does not do

- Sign-in uses a demo card with five made-up roles: taxpayer, spouse, preparer, reviewer, coordinator. No passwords, no real people. Staff roles hold made-up practice certifications.
- No IRS connection. The last step stays switched off. No IRS identifiers are set.
- Document upload is switched off.
- Do not type real taxpayer data into it. Every page carries a "Practice site. Do not enter real information" banner. Search engines are told to skip the site. A number that looks like an SSN but is not in the made-up range 900-70-xxxx is refused.
- Sign-in attempts are limited per address: 10 failed password attempts in 15 minutes, 60 practice sign-ins a minute (`docs/2026-12-25-sign-in-rate-limits.md`).

## Updates and the database

A change merged to `main` goes live by itself only after all 6 CI checks pass (`autoDeployTrigger: checksPass`). Render's rule: no deploy when a check fails or when no check ran (https://render.com/docs/deploys, read 2026-12-25).

Order of a deploy on the free plan:
1. Install and build.
2. `db:provision`: create the product database if the address names another one, then create or update the site's database login (`jawn_vita_efile_diy_runtime`) with the password Render generated (no superuser, no BYPASSRLS), and create the schema-owner role if missing. Safe to repeat. It stops with a plain message when the database user cannot create roles (CREATEROLE) or, for a renamed database, cannot create databases (CREATEDB).
3. `db:migrate`: apply new database changes.
4. Start the new version. Render keeps the old version serving until the new one answers `/api/health`.

If any of those fails, the last working version stays up (https://render.com/docs/deploys). The free plan has no pre-deploy command (https://render.com/docs/blueprint-spec, read 2026-12-25), so steps 2 and 3 run at the end of the build command. A failed build never reaches them.

Step 3 can succeed and step 4 can fail. The old version then keeps running against the new database. So each database change must work with the previous app version:
- Allowed: new tables, new columns that are optional or have a default, new indexes, dropping a NOT NULL rule.
- Not allowed in the same release: dropping or renaming tables or columns, changing a column's type, adding NOT NULL without a default, adding constraints or unique indexes, truncating.
- To remove something, stop using it in one release, drop it in the next.

A test enforces this for every migration after number 0013 (`app/tests/deploy/migrationCompat.test.ts`): it fails on the statements above unless the file carries `-- compat-ok: <reason of 10+ characters>`.

## Where the database owner address is visible

The deploy steps run inside the build command, and the build sees the same settings as the running site. So the database owner address is a setting on `vita-demo`, filled in by Render from the database. It is the owner login of that one database. What this repository does about it:
- The start command reads the database host from it, then removes it from the web process environment (`env -u ...`). The site's code cannot read it.
- The site signs in with a different login that cannot change the schema and sees only its own tenant's rows.
- The database accepts connections from inside Render only (`ipAllowList: []`).

## Encryption inside Render

Render's private-network connections use self-signed certificates, so `verify-full` cannot work there (https://render.com/docs/postgresql-creating-connecting, read 2026-12-25). The site and the deploy steps use encrypted connections without a certificate check for a Render private-network host (a bare name like `dpg-abc123-a`) or a Railway one (`docs/2026-12-26-railway-demo-settings.md`). Every other remote host keeps `verify-full`, and `require` is refused there. Tests: `app/tests/platform/privateNetworkDatabase.test.ts`.

## Tests

- `app/tests/integration/renderDatabase.postgres.test.ts` runs `db:provision` and `db:migrate` on a throwaway PostgreSQL as a Render-style user (creates roles and databases) against a suffixed database name. It checks the product database is created, nothing lands in the suffixed one, the runtime login passes the site's startup checks, and the two clear failure messages.
- `app/tests/integration/provisionRuntimeRole.postgres.test.ts` covers the same steps on the product database name, with a password reset.
- `app/tests/deploy/renderBlueprint.test.ts` pins `render.yaml`, including the database entry.

## Not verified

- No Render deploy was made from this change. Everything above comes from Render docs and tests on a local PostgreSQL.
- Render's docs read do not state which attributes the default database user has. The deploy step checks for CREATEROLE (and CREATEDB when the name differs) and stops with a message if they are missing. If Render's default user lacks CREATEROLE, the free Render database cannot be used with this design.
- Render's docs say Render may add a suffix to `databaseName`. The step handles both.
- Whether Render exposes service settings to the build command is not stated in the docs read. The setup relies on it.
- Free-plan memory is 512 MB. Peak use measured in `docs/2026-12-25-demo-rehearsal.md`: 207 MB.

## Sources, read 2026-12-25

- https://render.com/docs/blueprint-spec: `databases` fields (`databaseName` may get a suffix, `user`, `ipAllowList`, `postgresMajorVersion`), `fromDatabase` `connectionString`, `autoDeployTrigger`, no `preDeployCommand` on free.
- https://render.com/docs/postgresql-creating-connecting: internal URL, self-signed certificates, no `verify-ca` or `verify-full`, `sslmode=require`.
- https://render.com/docs/deploys: checksPass rules, a failed command keeps the last deploy, build then pre-deploy then start.
- https://render.com/docs/free: sleep after 15 minutes idle.
