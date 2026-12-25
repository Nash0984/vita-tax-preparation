# Demo setup: owner steps

Practice data only. Cost: $0. Time: about 30 minutes, most of it waiting for the first build.

You do 9 steps in two web sites (Neon for data, Render for the site). No terminal. Nothing here was done for you: no account, deploy or spend has happened.

## Before you start

You need:
- A GitHub login that can see `Nash0984/vita-tax-preparation`.
- A password manager, or a way to make two long passwords (see step 3).

## Steps

### Neon (the database)

1. Sign up at https://neon.com with the Free plan. Create a project. Pick region "AWS US West 2 (Oregon)". The Render site in step 6 uses Oregon too, and a short distance keeps pages fast.
2. In the project, open "Databases", choose "New database", name it `jawn_vita_efile_diy`, keep the default owner. The name must match exactly.
3. Make two passwords. Use letters and digits only, 32 or more characters, a different value for each. Write them down as "migration password" and "site password".
4. Open "SQL Editor". Pick the database `jawn_vita_efile_diy` at the top. Open the file `deploy/neon-roles.sql` in the repository on GitHub, copy all of it, paste it into the editor. Replace `<MIGRATION_PASSWORD>` with the migration password and `<RUNTIME_PASSWORD>` with the site password (keep the single quotes). Choose Run. Expect no red errors.
5. Open "Connect" (or "Connection details"). Turn the "Connection pooling" switch off. Copy the host name. It looks like `ep-something-123456.us-west-2.aws.neon.tech` and has no `-pooler` in it.

### Render (the site)

6. Sign up at https://render.com with the Free plan. Choose GitHub sign-in, then allow access to only the `vita-tax-preparation` repository.
7. Choose "New", then "Blueprint", then pick the repository and the `main` branch. Render reads `render.yaml` and lists one service, `vita-demo`, on the Free plan. Render asks for 3 values:
   - `JAWN_VITA_EFILE_DIY_DB_HOST`: the host from step 5.
   - `JAWN_VITA_EFILE_DIY_DB_PASSWORD`: the site password.
   - `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL`: type `postgresql://jawn_vita_efile_diy_migrate:` then the migration password, then `@`, then the host, then `/jawn_vita_efile_diy?sslmode=verify-full`. One line, no spaces.
   
   Choose "Apply". Render makes the other secrets itself.
8. Wait for the first build. It installs, builds, applies the database changes, then starts. The log ends with `VITA e-file server listening`. The service page then shows "Live" and its address, usually `https://vita-demo.onrender.com`.
9. Open the address. Expect the sign-in page with a demo card. Choose a role and sign in. A first visit after 15 idle minutes takes about a minute to wake.

If step 8 fails, the log names the cause. Fix the value in the service's "Environment" tab, then choose "Manual Deploy", then "Deploy latest commit".

## What the demo does and does not do

- Sign-in uses a demo card with four made-up roles: taxpayer, preparer, reviewer, coordinator. No passwords, no real people.
- No IRS connection. The last step stays switched off. No IRS identifiers are set.
- Document upload is switched off.
- Do not type real taxpayer data into it.

## Updates and the database

A change merged to `main` goes live by itself only after all 6 CI checks pass (`autoDeployTrigger: checksPass`). Render's rule: no deploy when a check fails or when no check ran (https://render.com/docs/deploys, read 2026-12-25).

Order of a deploy on the free plan:
1. Install and build.
2. Apply new database changes with the migration login.
3. Start the new version. Render keeps the old version serving until the new one answers `/api/health`.

If any of those fails, the last working version stays up (same page). The free plan has no pre-deploy command (https://render.com/docs/blueprint-spec, read 2026-12-25), so step 2 runs at the end of the build command. A failed build never reaches step 2. Rollback to the 2 most recent earlier deploys is possible on the free plan (https://render.com/docs/free).

Step 2 can succeed and step 3 can fail. The old version then keeps running against the new database. So each database change must work with the previous app version:
- Allowed: new tables, new columns that are optional or have a default, new indexes, dropping a NOT NULL rule.
- Not allowed in the same release: dropping or renaming tables or columns, changing a column's type, adding NOT NULL without a default, adding constraints or unique indexes, truncating.
- To remove something, stop using it in one release, drop it in the next.

A test enforces this for every migration after number 0013. It reads each new migration and fails on the statements above, unless the file carries a line `-- compat-ok: <reason of 10+ characters>`. Test: `app/tests/deploy/migrationCompat.test.ts`.

## Where the migration login is visible

The free plan runs the database changes inside the build command, and the build sees the same settings as the running site. So the migration login URL is a setting on the `vita-demo` service. What this repository does about it:
- The start command removes it from the running web process (`env -u ...`). The site's code cannot read it.
- The site itself signs in with a different login that cannot change the schema and sees only its own tenant's rows.
- Anyone with access to the Render service settings can still read it. Keep the Render workspace to one owner.

On a paid plan, a pre-deploy command would keep the URL out of the build as well. Moving there is a later choice.

## Why the database logins come from the SQL editor

The three database logins must not carry the Neon "superuser" group, because the site refuses to start with a login that skips row-level tenant rules. Logins made in Neon's role form join that group (https://neon.com/docs/manage/roles, read 2026-12-25). Logins made by SQL do not.

Two ways to create them were weighed:
- Run `deploy/neon-roles.sql` once by hand in Neon's SQL editor (chosen). Only you hold Neon owner access. Render never sees it.
- Create them during the deploy. That puts Neon's owner password in Render, a login that can drop the whole database. Rejected as less safe.

`deploy/neon-roles.sql` is tested: `app/tests/integration/neonRoles.postgres.test.ts` runs it on a throwaway PostgreSQL with a limited owner (as Neon's is), runs the real migration command through the migration login twice, and runs the site's startup role checks. It was not run on Neon itself. That test found that the migration login needs the right to read the schema it will own. Without it the second deploy fails. The file includes that right.

This replaces the role SQL in `docs/2026-12-25-demo-hosting.md`, which made the migration role a login. The runner needs it to be a role that cannot log in.

## Not verified

- No account or deploy was made. Everything above comes from Render and Neon docs and from tests on a local PostgreSQL.
- Render's docs read do not say in as many words that service settings are visible to the build command. The setup relies on it. If step 8 reports that the migration URL is missing, the free plan cannot run database changes in the build, and the fallback is a manual step.
- Free-plan memory is 512 MB. Peak use of this app was not measured.
- Neon's free plan suspends the database after 5 minutes idle. The first sign-in after that waits for it to wake.
- Page addresses and plan limits change. Re-read https://render.com/docs/free and https://neon.com/pricing on the day.

## Sources, read 2026-12-25

- https://render.com/docs/blueprint-spec: `autoDeployTrigger` values `commit`, `checksPass`, `off`. `preDeployCommand` on paid services only. `healthCheckPath`.
- https://render.com/docs/deploys: checksPass rules, failed command keeps the last deploy, build then pre-deploy then start.
- https://render.com/docs/free: sleep after 15 minutes idle, 750 free hours a month, 2 deploy rollback.
- https://render.com/docs/configure-environment-variables: `generateValue` and `sync: false`.
- https://neon.com/docs/manage/roles and https://neon.com/docs/connect/connection-pooling: SQL-made roles, direct host.
