# Railway settings for the VITA demo

Two services in one Railway project run the demo: a Postgres database and this repository. No one types or copies a password or key. Practice data only, and IRS sending stays off.

Render keeps working from `render.yaml` with no change.

## Order

1. Create a project, then deploy the `postgres` template. Keep the service name `Postgres`. Do not add public access.
2. Wait until its log says `database system is ready to accept connections`.
3. Add the app service from `Nash0984/vita-tax-preparation`, branch `main`. Its first deploy fails until steps 4 and 5 are done. That is expected.
4. Generate a public domain for the app service.
5. Set the variables, then the service settings, then redeploy.
6. Run the checks at the end of this page.

## App service settings

| Setting | Value |
| --- | --- |
| Builder | Railpack |
| Root directory | leave empty (the repository root) |
| Build command | `pnpm build` |
| Pre-deploy command | see below |
| Start command | see below |
| Health check path | `/api/health` |
| Health check timeout | 300 seconds |
| Restart policy | On failure, 10 retries |
| Draining time | 10 seconds |
| Sleep when idle (serverless) | on |
| Replicas | 1 |
| Wait for CI | on, so a change goes live only after the GitHub checks finish |
| Edge caching (CDN) | off |

Railpack installs the packages before the build command. It reads pnpm 10.28.0 from `packageManager` in `package.json`.

Pre-deploy command, one entry:

```sh
/bin/sh -c "cd app && node --import tsx server/provisionRuntimeRole.ts && node --import tsx server/migrate.ts"
```

Start command:

```sh
/bin/sh -c "cd app && exec env -u JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL node dist/server/index.js"
```

Postgres service: keep sleep off. The app stops when the database takes more than 8 seconds to answer at startup.

## App service variables

Fixed values:

| Name | Value |
| --- | --- |
| `RAILPACK_NODE_VERSION` | `24` |
| `jawn_vita_efile_diy_serve_client` | `1` |
| `VITA_DEMO_MODE` | `on` |
| `VITA_DOCUMENT_STORAGE` | `disabled` |
| `JAWN_VITA_EFILE_DIY_DB_NAME` | `jawn_vita_efile_diy` |
| `JAWN_VITA_EFILE_DIY_DB_USER` | `jawn_vita_efile_diy_runtime` |
| `VITA_PIN_KEY_ID` | `demo-1` |
| `VITA_SSN_INDEX_KEY_ID` | `demo-1` |

References. Railway fills these in:

| Name | Value |
| --- | --- |
| `JAWN_VITA_EFILE_DIY_DB_HOST` | `${{Postgres.RAILWAY_PRIVATE_DOMAIN}}` |
| `JAWN_VITA_EFILE_DIY_DB_PORT` | `${{Postgres.PGPORT}}` |
| `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `jawn_vita_efile_diy_webauthn_rp_id` | `${{RAILWAY_PUBLIC_DOMAIN}}` |
| `jawn_vita_efile_diy_webauthn_origin` | `https://${{RAILWAY_PUBLIC_DOMAIN}}` |

Secrets. Railway generates these:

| Name | What the app needs | Value |
| --- | --- | --- |
| `VITA_PIN_KEY` | base64 of exactly 32 bytes | `${{secret(43, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/")}}=` |
| `VITA_SSN_INDEX_KEY` | base64 of 32 bytes or more | `${{secret(43, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/")}}=` |
| `JAWN_VITA_EFILE_DIY_DB_PASSWORD` | 32 characters or more | `${{secret(64, "abcdef0123456789")}}` |
| `jawn_vita_efile_diy_session_secret` | any long random text | `${{secret(64, "abcdef0123456789")}}` |
| `AUDIT_HMAC_KEY` | any long random text | `${{secret(64, "abcdef0123456789")}}` |

The `=` after each 43-character value is part of the value.

Leave these unset:
- `PORT`: Railway sets it, and the app listens on it.
- `JAWN_VITA_EFILE_DIY_DB_SSL_MODE`: the app picks the right mode from the host name.
- Every name containing `mef` or `efin`: the app refuses to start in demo mode when one is set.
- `DATABASE_URL` on the app service: the app does not read it, and it would put the owner login in the web process.

## Watch the generated secrets

Railway's docs describe `secret()` for templates and for its config file, where the value is made once and kept. They do not say what an ordinary service variable does with it. One user reported a new value on every page load. Test it with check 6 below, without opening the values.

If the values change on each deploy, the demo still works. The pre-deploy step resets the database password each time, and the practice households start over anyway. Visitors are signed out by each deploy, and the audit records written before it no longer verify. Then use Railway's config file form, which keeps the value: `{ generator: "${{secret(64)}}", isSealed: true }`.

Listing the service's variables can print the values. List names only.

## What protects the database

- The web process signs in as `jawn_vita_efile_diy_runtime`. It cannot change the schema or read another agency's rows. The app refuses to start as a superuser.
- The template's owner login is a superuser. Only the pre-deploy command uses it. The start command removes it, and the app refuses to start when it is still there.
- The app service still lists the owner address as a setting, as on Render. Anyone who can open the project's settings can read it.
- The connection is encrypted. The certificate is not checked for a `<service>.railway.internal` host. Every other host still needs a full check, including Railway's public database address.

The certificate check is off because each Railway Postgres makes its own certificate authority on first boot. The app has no trusted copy of it, and Railway offers no variable that carries it. Reading it over the same connection would prove nothing. Railway's private network is encrypted with WireGuard and closed to other projects.

## Visitor addresses

Sign-in limits count tries per address. Railway names `X-Real-IP` as the visitor's address and overwrites any value a visitor sends. The app uses that header only when Railway's own `RAILWAY_ENVIRONMENT_ID` is present. On Render it still counts one proxy hop.

## Sleep and wake

- The app sleeps 5 to 10 minutes after its last outgoing traffic. It closes idle database connections after 30 seconds, so they do not keep it awake. A cleanup of old sessions runs about every 15 minutes while it is awake and can delay sleep once.
- The first visit after sleep starts the app again. Railway says that first request may get a 502 answer. Reload the page.
- Each start clears what visitors typed, and the next practice sign-in puts the households back. The same happens at the first sign-in after 6 hours awake. Someone still signed in from before a sleep sees empty lists until a new practice sign-in.

## Checks after the first deploy

1. The pre-deploy log shows `[provision] runtime role ready` and `migrations complete`.
2. The app log shows `VITA product boundary preflight passed`, `VITA e-file server listening` and `Demo data restored`.
3. `GET /api/health/ready` answers 200.
4. The demo sign-in works for all five roles, over `https`.
5. Visitor address: send `POST /api/auth/demo/sign-in` with the body `{"persona":"none"}` and read the `RateLimit` header. The `pk` part names the address in scrambled form. It must stay the same when the request carries a made-up `X-Forwarded-For` or `X-Real-IP`, and differ from another network.
6. Secrets: sign in, redeploy, reload. Still signed in means the secrets are kept.
7. After 15 idle minutes the app service shows as sleeping, and a visit wakes it.

## Verified on live Railway (2026-12-26)

Project `vita-tax-preparation-demo`, service `vita-demo` at `https://vita-demo-production.up.railway.app`, commit `78959c0` (PR #97):

- PostgreSQL 18 (`ghcr.io/railwayapp-templates/postgres-ssl:18`): pre-deploy logged `[provision] runtime role ready` and applied all 15 migrations (`0000`–`0014`).
- Startup logs: `VITA product boundary preflight passed`, `VITA e-file server listening`, `Demo data restored`. (An `error`-level deprecation line from eager `@google-cloud/storage` construction was observed on boot; fixed in PR #98.)
- Sleep and wake + readiness: woke cleanly from `SLEEPING`; `GET /api/health/ready` returned HTTP 200 `{"status":"ok"}` with `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`. `GET /robots.txt` returned `User-agent: *\nDisallow: /`.
- Demo sign-in over HTTPS: all 5 personas (`taxpayer`, `spouse`, `preparer`, `reviewer`, `coordinator`) returned HTTP 200 with `HttpOnly; Secure; SameSite=Lax` cookies and matching `/api/auth/me` roles.
- Visitor address anti-spoofing (Check 5): `POST /api/auth/demo/sign-in` (`{"persona":"none"}`) returned the same `RateLimit-Policy` partition key (`pk`) across baseline, spoofed `X-Forwarded-For: 203.0.113.10`, and spoofed `X-Real-IP: 198.51.100.20` (remaining quota decremented `54 -> 53 -> 52`).

Post-merge update (`ba129a9`, deployment `ad4e635b-8f46-44eb-9d62-f094650154bd`, `2026-12-26T19:14:25Z`):

- Logs (`19:14:40Z`–`19:22:26Z`) showed `[provision] runtime role ready`, `[migrate] jawn_vita_efile_diy migrations complete (15 discovered)`, `VITA product boundary preflight passed`, `VITA e-file server listening`, and `Demo data restored` with **zero error or warning lines** (confirming PR #98 eliminated the `@google-cloud/storage` deprecation log). Container shut down cleanly to `SLEEPING` after idle timeout (`19:22:26Z`).
- `describe-service` confirmed `customDomains: []` and `checkSuites: false`. The custom domain `vita.appliedpolicysystems.com` was attached later, on Dec 27, 2026.

Browser checks (2026-12-26), on the same Railway address:

- Check 6, secrets: still signed in after one redeploy of the app service, and again after the next build from `main`.
- Calculations: 2025, wages $38,000, standard deduction $15,750, tax $2,435. 2026, wages $36,000, standard deduction $16,100, tax $2,143. Both match a hand calculation.
- Check 7, sleep: the app slept about 7.5 minutes after the last visit.

## Checked again (2027-01-01)

Commit `65c54e3`, after PR #146 removed the demo sign-in and the practice households:

- Wake: with the service asleep, the sign-in page opened in under 20 seconds, with no 502. `GET /api/health/ready` then answered `{"status":"ok"}`.
- The footer says that the app cannot send returns yet and not to enter real taxpayer information.
- Checks 2, 4 and 5 above name the demo sign-in and `Demo data restored`. They no longer apply as written. The `VITA_DEMO_MODE` variable no longer does anything.
- Search engines: the demo-mode block went with demo mode. Since #156 (Jan 1, 2027) every answer carries `X-Robots-Tag: noindex, nofollow` again, and `/robots.txt` allows crawling so crawlers can read that header. Setting `ALLOW_SEARCH_ENGINES=yes` lifts it. Leave it unset until the app can file returns.

## Still not verified or drifted

- Custom domain & WebAuthn (`2026-12-27`): `https://vita.appliedpolicysystems.com` is live (`GET /api/health/ready` `200`, `robots.txt` `Disallow: /`, anti-spoofing `RateLimit-Policy` `pk` identical across baseline and spoofed `X-Forwarded-For` / `X-Real-IP`). `jawn_vita_efile_diy_webauthn_rp_id` and `jawn_vita_efile_diy_webauthn_origin` are now set explicitly to `vita.appliedpolicysystems.com` and `https://vita.appliedpolicysystems.com` (`skipDeploys: true`; apply on next deploy).
- Service setting `Wait for CI` (`checkSuites`): currently `false` on the live `vita-demo` service; this is the sole remaining manual dashboard toggle (`vita-demo` -> Settings -> Source -> Wait for CI).

## Sources, read 2026-12-26

- https://docs.railway.com/deployments/pre-deploy-command: runs after the build, in its own container, with the private network and the service's variables. A failure stops the deploy.
- https://docs.railway.com/networking/private-networking/how-it-works: `<service>.railway.internal`, not reachable during a build, WireGuard, closed to other projects.
- https://docs.railway.com/networking/public-networking/specs-and-limits: `X-Real-IP`, `X-Forwarded-Proto` is always `https`.
- https://docs.railway.com/deployments/serverless: sleep, wake, the possible 502.
- https://docs.railway.com/deployments/healthchecks: 300 seconds, uses `PORT`, runs only during a deploy when sleep is on.
- https://docs.railway.com/deployments/github-autodeploys: Wait for CI. A failed workflow skips the deploy.
- https://docs.railway.com/templates/create and https://docs.railway.com/infrastructure-as-code/reference: `secret(length, alphabet)`.
- https://github.com/railwayapp-templates/postgres-ssl: the certificate authority, the names in the certificate.
- https://github.com/railwayapp/railpack: Node and pnpm versions, install settings, the start shell.
