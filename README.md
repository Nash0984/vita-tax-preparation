# VITA tax preparation

A standalone tool for volunteer tax preparation sites: taxpayer intake, preparer and reviewer work, consent and signature, site and volunteer administration, and an e-file queue. It uses practice data only and does not transmit to the IRS.

## Status

This repository starts as an extraction of `artifacts/jawn-vita-efile-diy` from `jawnarch` (commit a62b2ce), with the two workspace libraries it needs and three support files that used to sit outside the app. Nothing else has been merged in yet. The plan to combine the other VITA implementations is in the VITA tool research document.

| Check | Result on 2026-12-25 |
| --- | --- |
| `pnpm install` | passes with no monorepo around it |
| `pnpm run typecheck` | passes (`app`, `lib/document-security`, `lib/policy-parameters`) |
| `lib/policy-parameters` tests | 29 of 29 pass |
| `lib/document-security` tests | 3 of 3 pass |
| `app` node tests | 18 of 18 pass |
| `app` vitest | 489 pass, 4 fail, 2 skipped (47 files) |

The 4 failures are all in `app/tests/e2e/auditReconstruction.test.ts` and fail the same way in `jawnarch`: the test calls `MefTransmissionService.transmit` without reserving a submission first, so the service throws "The transmission was already reconciled". The test predates the reservation step. It needs a deliberate fix. It has not been skipped.

## Layout

- `app/`: Express, Drizzle and React app. Its own Postgres schema, `jawn_vita_efile_diy`.
- `app/support/`: files that used to live in the monorepo (`migrationHistory`, `migrationOwnerRole`, and the disposable Postgres helper for tests).
- `lib/document-security/`, `lib/policy-parameters/`: the two libraries the app imports.

## Run the tests

Postgres tests start a disposable cluster, so run as a user other than root with `initdb` and `pg_ctl` on the path:

```sh
pnpm install
PATH=$PATH:/usr/lib/postgresql/16/bin pnpm run test
```

## Boundaries

- Practice data only. No real taxpayer information.
- No IRS transmission. The transmission code in this app is incomplete: it has no SOAP envelope, WS-Security or client certificate.
- Return data is deleted when a site's filing season ends.
