# Demo hosting plan (2026-12-25)

> Update 2027-01-01: #146 removed demo mode, the demo sign-in and the practice households. This note stays as the record for `render.yaml`, which stays until the owner decides about the Render copy. The live site runs on Railway (`docs/2026-12-26-railway-demo-settings.md`).

> Update 2026-12-25: the role SQL and the deploy steps below are replaced by `docs/2026-12-25-demo-setup-owner-steps.md` and `render.yaml`. The migration role must not be a login.


Recommendation: Render free web service for the app, Neon free plan for the database. Cost: $0 per month. Nothing was created, deployed or spent for this note.

Limits set by the brief: no new monthly cost, Neon for databases, no Replit, no Vercel.

## What the app needs

Read from `package.json`, `app/package.json`, `app/server/`, `README.md`, `docs/`.

| Need | Finding | Source |
| --- | --- | --- |
| Node | 24 or newer (`engines`, CI uses 24) | `package.json`, `.github/workflows/ci.yml` |
| Package manager | pnpm 10.28.0 workspace (`app`, `lib/*`) | `pnpm-workspace.yaml`, CI |
| Server type | One long-running Express process. Not serverless. It listens on `PORT` (default 3004), host 0.0.0.0. | `app/server/index.ts` |
| Client | Vite build to `app/dist/public`. The server serves it only when `jawn_vita_efile_diy_serve_client=1`. | `app/server/app.ts` |
| Build | `pnpm install --frozen-lockfile && pnpm build` (runs `vite build`, a type check, then an esbuild server bundle to `app/dist/server/index.js`) | `app/package.json`, `app/scripts/build-server.mjs` |
| Start | `node dist/server/index.js`, working directory `app` (`pnpm --filter ./app run start` runs the same command, but needs pnpm on the running machine) | `app/package.json`, `render.yaml` |
| Migrate | `pnpm --filter ./app run db:migrate` with `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL`. 11 migrations, `0000` to `0010`. | `app/server/migrate.ts` |
| Health | `GET /api/health` (liveness), `GET /api/health/ready` (runs `select 1`) | `app/server/app.ts` |
| Sessions | Postgres table `jawn_vita_efile_diy.session` through connect-pg-simple. Cookie `vita.sid`, Secure, 8 hours. `trust proxy` is 1, so one proxy hop is fine. | `app/server/identity/auth.ts` |
| Staff sign-in | Password plus WebAuthn passkey. Needs an RP ID and an origin that match the public URL. | `app/server/identity/auth.ts` |

### Database

- Postgres with row level security. 14 `ENABLE ROW LEVEL SECURITY` statements in the baseline, more in `0007` to `0009`. Tenant scope comes from `set_config('app.tenant_id', ..., true)` inside each request transaction.
- Two fixed roles must exist before the first migration: `jawn_vita_efile_diy_runtime` (app) and `jawn_vita_efile_diy_migrations` (migrations). Database name must be `jawn_vita_efile_diy`. Schema is `jawn_vita_efile_diy`.
- At boot the app refuses to start if the runtime role is superuser, has BYPASSRLS, CREATEROLE or CREATEDB, owns schema objects, or can reach another `jawn_*` schema (`assertRestrictedDatabaseRole`, `assertTenantRlsCoverage`).
- SSL must be `verify-full` for any non-local host. The pool sets `options=-c search_path=jawn_vita_efile_diy,pg_catalog` as a connection startup parameter.

### Neon fit

- Roles made in the Neon Console or API join `neon_superuser`, which carries BYPASSRLS (Neon "Manage roles", read 2026-12-25). The app would refuse to boot with such a role. Create both roles with SQL instead. SQL-created roles do not get `neon_superuser`.
- Use the direct host, not the `-pooler` host. Neon's pooler is PgBouncer in transaction mode and does not support session `SET`. The app's `search_path` startup option is a session setting (Neon "Connection pooling", read 2026-12-25). I did not test whether the pooler rejects that option. Direct is the safe choice.
- A direct connection on a 0.25 CU compute allows about 105 connections. The app pool uses the `pg` default of 10.
- Postgres 16 or newer: a role made by `neondb_owner` with SQL needs `GRANT <role> TO CURRENT_USER` before `neondb_owner` can use it. The migration `0000` checks `current_user` and the schema owner, so run it as `jawn_vita_efile_diy_migrations`, not as `neondb_owner`.

### File storage

- Taxpayer document upload uses `@google-cloud/storage` through a Replit sidecar at `http://127.0.0.1:1106` (`app/server/platform/objectStorage.ts`). Off Replit that address does not exist. `POST /api/.../documents/upload-url` and the document routes will return errors.
- A demo can skip document upload. Making upload work needs a code change (an S3 or GCS client). That change is outside this note.
- `PRIVATE_OBJECT_DIR` and `AUDIT_HMAC_KEY` are read by that module.

### Other behavior that affects hosting

- Egress guard: the server replaces global `fetch` and blocks every host except localhost, the MeF endpoint, the IEE referral URL and the `SENTRY_DSN` host.
- IRS transmission is incomplete by design. No MeF endpoint is needed for a demo.
- First administrator: the public bootstrap routes return 410. The first admin is appointed with `POST /api/auth/authority/appointments`, which needs the header `X-VITA-Authority-Registrar-Key` equal to `jawn_vita_efile_diy_authority_registrar_key`. Without that variable the route answers 404.
- Practice data only. Do not load real taxpayer data into a free demo host.

## Environment variables

Names are from `process.env` reads in `app/server`, plus the README.

| Name | Required | Secret | Purpose |
| --- | --- | --- | --- |
| `NODE_VERSION` | host setting | no | Set to 24 on the host. |
| `PORT` | set by host | no | Listen port. Render injects it. |
| `jawn_vita_efile_diy_serve_client` | yes | no | `1` serves the built client. |
| `JAWN_VITA_EFILE_DIY_DB_HOST` | yes | no | Neon direct host. |
| `JAWN_VITA_EFILE_DIY_DB_PORT` | yes | no | `5432`. |
| `JAWN_VITA_EFILE_DIY_DB_NAME` | yes | no | Must be `jawn_vita_efile_diy`. |
| `JAWN_VITA_EFILE_DIY_DB_USER` | yes | no | Must be `jawn_vita_efile_diy_runtime`. |
| `JAWN_VITA_EFILE_DIY_DB_PASSWORD` | yes | yes | Runtime role password. |
| `JAWN_VITA_EFILE_DIY_DB_SSL_MODE` | no | no | Default `verify-full` for non-local hosts. Leave unset. |
| `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL` | for migrate only | yes | Full URL for `jawn_vita_efile_diy_migrations`. Keep it out of the running service where possible. |
| `jawn_vita_efile_diy_session_secret` or `SESSION_SECRET` | yes | yes | Session signing. The server exits without it. |
| `jawn_vita_efile_diy_audit_hmac_key` or `AUDIT_HMAC_KEY` | yes | yes | Audit chain and upload capabilities. The server exits without it. |
| `jawn_vita_efile_diy_webauthn_rp_id` | yes for staff sign-in | no | Host name of the public URL, no scheme. |
| `jawn_vita_efile_diy_webauthn_origin` | yes for staff sign-in | no | Full origin, for example `https://<name>.onrender.com`. |
| `jawn_vita_efile_diy_authority_registrar_key` | to appoint the first admin | yes | Header secret for the appointment route. |
| `VITA_PIN_KEY_ID`, `VITA_PIN_KEY` | for the Form 8879 ceremony | `VITA_PIN_KEY` yes | AES-256-GCM key, `openssl rand -base64 32`. |
| `VITA_SSN_INDEX_KEY_ID`, `VITA_SSN_INDEX_KEY` | for returning-client lookup | `VITA_SSN_INDEX_KEY` yes | Without them `/api/carryforward` answers 503. |
| `VITA_SSN_INDEX_PREVIOUS_KEYS` | no | yes | JSON of old keys. |
| `PRIVATE_OBJECT_DIR` | only for document upload | no | `bucket/prefix`. Upload cannot work off Replit today. |
| `SENTRY_DSN` | no | yes | Crash reports to a self-hosted GlitchTip. |
| `jawn_vita_efile_diy_mef_endpoint`, `jawn_vita_efile_diy_mef_efin`, `jawn_vita_efile_diy_mef_software_id` | no | no | IRS transmission. Leave unset. |
| `JAWN_IEE_BENEFIT_REFERRAL_URL`, `JAWN_VITA_BENEFITS_REFERRAL_SECRET` | no | secret is yes | Benefit referral. Leave unset. |
| `JAWN_API_RULES_CONTRACT_URL`, `JAWN_API_RULES_CONTRACT_TOKEN` | no | token is yes | Rules contract service. Leave unset. |
| `jawn_vita_efile_diy_base_path` | no | no | URL prefix. Leave unset. |
| `VITA_SCHEMA_ROOT` | no | no | PA-40 XML schema folder. Defaults to the working directory. |
| `jawn_vita_efile_diy_signature_key` | no | yes | Fallback for the signature hash when `AUDIT_HMAC_KEY` is unset. |

## Options compared

All prices read on 2026-12-25 unless a date says otherwise. The Cloudflare, Cloud Run and Fly pages carry an "acquired" date from the fetch tool, shown in the table.

| Host | Source and read date | Free for an always-reachable Node web service? | Limits that matter | Verdict |
| --- | --- | --- | --- | --- |
| Render | https://render.com/pricing (2026-12-25), https://render.com/docs/free (2026-12-10) | Yes. Free web service, $0 per month. | 512 MB RAM, 0.1 CPU. Sleeps after 15 minutes without inbound traffic. 750 free instance hours per month per workspace, then suspended. No persistent disk. Hobby workspace: 2 custom domains, 5 GB bandwidth, 500 build minutes. No card needed for the free service, per the docs wording on "haven't added a payment method". | Recommended |
| Neon (database) | https://neon.com/pricing (2026-12-25) | Yes. Free plan, $0. | 100 CU-hours per project per month. 1 GB storage per project. Scale to zero after 5 minutes, cannot be turned off. Up to 2 CU autoscale. 10 branches. Compute suspends if the 100 CU-hours or 5 GB transfer run out. No card needed. | Required by the brief |
| Koyeb | https://www.koyeb.com/docs/faqs/pricing (2026-12-06), https://www.koyeb.com/pricing (2026-12-25) | Yes. One free web service. | 512 MB RAM, 0.1 vCPU, 2 GB disk. Frankfurt or Washington, D.C. only. Free Koyeb Postgres is 5 hours active time, 1 GB, which is why Neon is used instead. I did not read the free instance sleep rules. | Backup choice |
| Railway | https://railway.com/pricing (2026-12-25) | Partly. Free plan $0 with $5 monthly usage credit. | 1 vCPU and 0.5 GB per service. Sleeps after 5 to 10 minutes without outbound traffic. 0 custom domains on Free. Trial credit is a one-time $5 for 30 days. | Not chosen: no custom domain, credit can run out |
| Google Cloud Run | https://cloud.google.com/run/pricing (2026-12-20), https://cloud.google.com/free/docs/free-cloud-features (2026-11-25) | Within a free tier. Needs a Google Cloud billing account. | Request billing free tier per month: 180,000 vCPU-seconds, 360,000 GiB-seconds, 2 million requests, 1 GB North America egress. Overage bills the card. Scales to zero. The page read says nothing about card requirements for the free tier beyond the billing account. | Not chosen: a card on file turns any overage into a charge |
| Fly.io | https://fly.io/docs/about/free-trial/ (2026-09-23), https://fly.io/docs/about/pricing/ (2026-09-23) | No. Trial only. | Trial is 2 VM hours or 7 days, machines stop after 5 minutes. Adding a card ends the trial. Smallest paid machine is 256 MB at $2.53 per month. | Rejected: costs money |
| Cloudflare | https://developers.cloudflare.com/containers/pricing/ (2026-08-28), https://developers.cloudflare.com/workers/platform/pricing/ (2026-12-24) | No for this app. | Containers on the Free plan show N/A for memory, CPU and disk. Containers need Workers Paid. Workers Free allows 10 ms CPU per invocation, which does not fit an Express app with sessions and PDF work. | Rejected: needs a paid plan or a rewrite |

## Recommendation

Render free web service plus Neon free plan.

Why: it is the only option read that runs a long-lived Node process, takes a custom domain, shows no card requirement and costs $0 with no overage path. Koyeb is the fallback if Render changes terms.

### Cost

- Render free web service: $0 per month.
- Neon Free plan: $0 per month.
- Domain: $0 if the demo uses the `onrender.com` address. A custom domain costs what the registrar charges, and that is outside the brief.
- Total new monthly cost: $0.

### Limits that matter for a demo

- Sleep: the service spins down after 15 minutes idle. The first request after that waits for a restart. The docs page read gives no cold start time. Expect tens of seconds and test it. Open the URL a few minutes before the demo.
- Neon also suspends after 5 minutes. The first query after that resumes the compute. Add that wait to the first sign-in.
- Hours: 750 instance hours per month. A service that is awake all month uses about 744. Sleeping time does not count.
- Memory: 512 MB. The app loads `jspdf`, `pdf-lib` and `xmllint-wasm`. Peak memory was not measured. If the service restarts with out-of-memory errors, the Render free tier cannot host it.
- Disk: none that persists. The app writes no local files by design, but file upload does not work anyway (see File storage).
- Database size: 1 GB per Neon project. Compute: 100 CU-hours per project per month.
- Builds: 500 pipeline minutes per month on Hobby. A pnpm install, Vite build and type check should use a few minutes each.
- Sessions survive a restart because they live in Postgres.
- Egress: 5 GB per month included, then a bill if a card is on file, otherwise suspension.

## Steps that need the owner

Nothing below was done.

1. Create a Neon account and a project. Pick a US region near the Render region.
2. Create a Render account. Connect GitHub to `Nash0984/vita-tax-preparation`. Render asks for sign-in and GitHub authorization.
3. Generate the secrets on a trusted machine and store them in the Render dashboard, not in the repository.
4. Decide the public URL. WebAuthn needs it before staff can register passkeys.
5. Approve any custom domain and its DNS records. Skip if the demo uses `onrender.com`.
6. Provide the first administrator's approval reference and digest for the appointment call. The appointment route takes `tenantId`, `username`, `approvalReference`, `approvalDigest` and `appointedBy`.
7. Decide whether the demo shows document upload. If yes, someone must approve the storage code change first.

## Deploy steps, for later

Run these only after the owner step list is done.

1. In Neon, create a project. Note the direct host (no `-pooler`). Keep the default database for the owner role, then create the app database.
2. In the Neon SQL editor, as the owner role, run SQL (not the Console role form) to create the two roles. Replace the passwords with generated values.
   ```sql
   CREATE ROLE jawn_vita_efile_diy_migrations LOGIN PASSWORD '<generated>';
   CREATE ROLE jawn_vita_efile_diy_runtime LOGIN PASSWORD '<generated>' NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
   CREATE DATABASE jawn_vita_efile_diy OWNER jawn_vita_efile_diy_migrations;
   ```
   Grant `CONNECT` on the database to the runtime role. If a Postgres 16 error says the owner cannot `SET ROLE`, run `GRANT jawn_vita_efile_diy_migrations TO CURRENT_USER`. Confirm with `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'jawn_vita_efile_diy_runtime'` that both are false.
3. From a trusted machine, run the migrations once:
   ```sh
   pnpm install --frozen-lockfile
   JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL='postgresql://jawn_vita_efile_diy_migrations:<pw>@<direct-host>/jawn_vita_efile_diy?sslmode=verify-full' \
     pnpm --filter ./app run db:migrate
   ```
4. In Render, create a Web Service from the repository, plan Free, region near Neon, root directory the repository root.
   - Build command: `corepack enable && pnpm install --frozen-lockfile && pnpm build`
   - Start command: `cd app && node dist/server/index.js`
   - Health check path: `/api/health`
   - Environment: every row marked yes in the table above, plus `NODE_VERSION=24`.
5. Deploy. Watch the log for `VITA product boundary preflight passed` and `VITA e-file server listening`. A boot failure names the check that failed.
6. Set `jawn_vita_efile_diy_webauthn_rp_id` and `jawn_vita_efile_diy_webauthn_origin` to the live Render address, then redeploy.
7. Call `GET /api/health/ready` to confirm the database answers.
8. Appoint the first administrator with `POST /api/auth/authority/appointments`, then register a passkey.
9. Remove `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL` from the service if it was added there.
10. To stop spending risk and exposure after the demo, suspend the Render service and delete the Neon project.

## Not checked

- No account was created and no call was made to any host except reading the pricing pages above.
- Memory use under 512 MB, cold start time, and the Neon pooler's treatment of the `options` startup parameter were not measured.
- Whether Render needs a card for a free web service was inferred from its docs wording. Confirm at sign-up.
- The pricing pages are not versioned. Re-read them on the day of the deploy.
