# Demo setup: owner steps

Practice data only. Cost: $0. Time: about 30 minutes, most of it waiting for the first build.

You do 5 steps in two web sites (Neon for data, Render for the site). No terminal. Nothing here was deployed or spent by the repository work.

## Before you start

You need a GitHub login that can see `Nash0984/vita-tax-preparation`. The Neon project (region us-east-1, Postgres 17, database `jawn_vita_efile_diy`) already exists.

## Steps

1. In Neon, open the project, then "Connect". Pick the database `jawn_vita_efile_diy` and the role `neondb_owner`. Turn "Connection pooling" off, so the host has no `-pooler` in it. Copy the connection string. It starts with `postgresql://neondb_owner:` and ends with `/jawn_vita_efile_diy?sslmode=require`. Change `sslmode=require` to `sslmode=verify-full`.
2. Sign up at https://render.com with the Free plan. Choose GitHub sign-in and allow access to only the `vita-tax-preparation` repository.
3. Choose "New", then "Blueprint", then pick the repository and the `main` branch. Render reads `render.yaml` and lists one service, `vita-demo`, Free plan, Virginia. Render asks for one value, `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL`. Paste the string from step 1. Choose "Apply". Render makes every other secret itself.
4. Wait for the first build. It installs, builds, sets up the site's database login, applies the database changes, then starts. The log ends with `VITA e-file server listening`, and the service shows "Live" with its address, usually `https://vita-demo.onrender.com`.
5. Open the address. Expect the sign-in page with a practice card. Choose a role and sign in. A first visit after 15 idle minutes takes about a minute.

If step 4 fails, the log names the cause. Fix the value in the service's "Environment" tab, then choose "Manual Deploy", then "Deploy latest commit".

## What the demo does and does not do

- Sign-in uses a demo card with five made-up roles: taxpayer, spouse, preparer, reviewer, coordinator. No passwords, no real people. Staff roles hold made-up practice certifications.
- No IRS connection. The last step stays switched off. No IRS identifiers are set.
- Document upload is switched off.
- Do not type real taxpayer data into it. Every page carries a "Practice site. Do not enter real information" banner. Search engines are told to skip the site. A number that looks like an SSN but is not in the made-up range 900-70-xxxx is refused.
- Everyone who has the address shares one practice tenant. The practice households are restored every time the free site wakes, and again at the first sign-in after 6 hours awake (`docs/2026-12-25-demo-reset.md`).
- Sign-in attempts are limited per address: 10 failed password attempts in 15 minutes, 60 practice sign-ins a minute (`docs/2026-12-25-sign-in-rate-limits.md`).

## Updates and the database

A change merged to `main` goes live by itself only after all 6 CI checks pass (`autoDeployTrigger: checksPass`). Render's rule: no deploy when a check fails or when no check ran (https://render.com/docs/deploys, read 2026-12-25).

Order of a deploy on the free plan:
1. Install and build.
2. `db:provision`: create or update the site's database login (`jawn_vita_efile_diy_runtime`) with the password Render generated, no superuser, no BYPASSRLS. Create the schema-owner role if missing. Safe to repeat. A changed generated password is applied on the next deploy.
3. `db:migrate`: apply new database changes.
4. Start the new version. Render keeps the old version serving until the new one answers `/api/health`.

If any of those fails, the last working version stays up (same page). The free plan has no pre-deploy command (https://render.com/docs/blueprint-spec, read 2026-12-25), so steps 2 and 3 run at the end of the build command. A failed build never reaches them. Rollback to the 2 most recent earlier deploys is possible on the free plan (https://render.com/docs/free).

Step 3 can succeed and step 4 can fail. The old version then keeps running against the new database. So each database change must work with the previous app version:
- Allowed: new tables, new columns that are optional or have a default, new indexes, dropping a NOT NULL rule.
- Not allowed in the same release: dropping or renaming tables or columns, changing a column's type, adding NOT NULL without a default, adding constraints or unique indexes, truncating.
- To remove something, stop using it in one release, drop it in the next.

A test enforces this for every migration after number 0013. It reads each new migration and fails on the statements above, unless the file carries a line `-- compat-ok: <reason of 10+ characters>`. Test: `app/tests/deploy/migrationCompat.test.ts`.

## Where the Neon owner connection string is visible

The deploy steps run inside the build command, and the build sees the same settings as the running site. So the owner connection string is a setting on the `vita-demo` service. It is the `neondb_owner` login, which can change or drop anything in the Neon project. What this repository does about it:
- The start command reads the database host from it, then removes it from the web process environment (`env -u ...`). The site's code cannot read it.
- The site signs in with a different login that cannot change the schema and sees only its own tenant's rows.
- Anyone with access to the Render service settings can read it. Keep the Render workspace to one owner. Rotate the `neondb_owner` password in Neon when the demo ends.

The alternative, a narrower owner login, needs a role created by hand in Neon's SQL editor first. It was weighed and not chosen, to keep the owner's part to one pasted value.

## Tests

`app/tests/integration/provisionRuntimeRole.postgres.test.ts` runs `db:provision` and `db:migrate` on a throwaway PostgreSQL with a limited owner (as Neon's is, no superuser), twice, resets the password, and runs the site's startup role checks. It also found that PostgreSQL 16 refuses `ALTER ROLE ... NOBYPASSRLS` from a role without BYPASSRLS, so repeat runs change only ordinary attributes and then check the rest. It was not run on Neon itself. `app/tests/deploy/renderBlueprint.test.ts` pins `render.yaml`.

This replaces the role SQL in `docs/2026-12-25-demo-hosting.md`, which made the migration role a login.

## Not verified

- No account or deploy was made. Everything above comes from Render and Neon docs and from tests on a local PostgreSQL.
- Render's docs read do not say in as many words that service settings are visible to the build command. The setup relies on it. If step 8 reports that the migration URL is missing, the free plan cannot run database changes in the build, and the fallback is a manual step.
- Free-plan memory is 512 MB. Peak use of this app was not measured.
- Neon's free plan suspends the database after 5 minutes idle. The first sign-in after that waits for it to wake.
- Page addresses and plan limits change. Re-read https://render.com/docs/free and https://neon.com/pricing on the day.

## Rehearsal

A clean checkout of `main` was built with the `render.yaml` build command and started with its start command, using only the settings in `render.yaml`, against a throwaway PostgreSQL with a limited owner. Build, provision, migrate and start all passed, `/api/health` and `/api/health/ready` answered ok, and one single household went through the whole ceremony and produced its PDF. Peak memory of the web process was 207 MB, against the 512 MB free limit. Details and deviations: `docs/2026-12-25-demo-rehearsal.md`.

## Sources, read 2026-12-25

- https://render.com/docs/blueprint-spec: `autoDeployTrigger` values `commit`, `checksPass`, `off`. `preDeployCommand` on paid services only. `healthCheckPath`.
- https://render.com/docs/deploys: checksPass rules, failed command keeps the last deploy, build then pre-deploy then start.
- https://render.com/docs/free: sleep after 15 minutes idle, 750 free hours a month, 2 deploy rollback.
- https://render.com/docs/configure-environment-variables: `generateValue` and `sync: false`.
- https://neon.com/docs/manage/roles and https://neon.com/docs/connect/connection-pooling: SQL-made roles, direct host.
