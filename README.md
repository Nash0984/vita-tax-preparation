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
| `app` vitest | 489 pass, 4 fail, 2 skipped (47 files). The 4 are fixed in the stage 1 pull request. |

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

## IRS schema tests

Two tests in `app/tests/integration/form1040-mef-amounts.test.ts` validate output against the official IRS TY2025 schemas. The schema bundle is public but is not vendored here, so both tests skip with a stated reason until you point them at a local copy.

1. Download the TY2025 individual (Form 1040) schemas from the IRS page "Modernized e-File (MeF) Schemas and Business Rules": https://www.irs.gov/e-file-providers/modernized-e-file-mef-schema-and-business-rules
2. Unzip the bundle.
3. Run from `app/`:

```sh
VITA_TY2025_MEF_SCHEMA_DIR=/path/to/unzipped/bundle pnpm exec vitest run tests/integration/form1040-mef-amounts.test.ts
```

| Variable | Used by | Meaning |
| --- | --- | --- |
| `VITA_TY2025_MEF_SCHEMA_DIR` | both tests | Root of the unzipped bundle. Holds `IndividualIncomeTax/Ind1040/IRS1040/IRS1040.xsd` and `Common/efileAttachments.xsd`. |
| `VITA_TY2025_OFFICIAL_RETURN_XSD` | second test | Full path to `Return1040.xsd`. Defaults to `IndividualIncomeTax/Ind1040/Return1040.xsd` under the root. |
| `VITA_SCHEMA_ROOT` | PA-40 XML validation | Folder that holds `integrations/state/schema/xsd/`. Defaults to the working directory. |

An optional CI job that fetches the bundle from the IRS is planned for the CI stage. It will not block merges.

## ERO PIN key

The Form 8879 ERO PIN is stored only as an AES-256-GCM envelope. The key is not in the repository or the database. Set both variables before the ceremony runs:

| Variable | Meaning |
| --- | --- |
| `VITA_PIN_KEY_ID` | Name of the current key, for example `2026-a`. Stored in each envelope so old keys keep working. |
| `VITA_PIN_KEY` | Encrypts the ERO PIN and, on 2026 returns, the answers only the client gives. 32 random bytes, base64. Generate one with `openssl rand -base64 32`. |

To rotate, keep the old key available to the keyring, set the new id as current, and re-encrypt nothing: old envelopes open with their own key id.

## SSN index key

Returning-client lookup stores a keyed HMAC-SHA-256 of the SSN, never the SSN. Without these variables the `/api/carryforward` routes answer 503 and nothing is stored.

| Variable | Meaning |
| --- | --- |
| `VITA_SSN_INDEX_KEY_ID` | Name of the current key, for example `2026-a`. Written on every index row. |
| `VITA_SSN_INDEX_KEY` | 32 random bytes or more, base64. Generate one with `openssl rand -base64 32`. Each site gets its own key derived from it. |
| `VITA_SSN_INDEX_PREVIOUS_KEYS` | Optional JSON, `{"2025-a":"base64"}`. Keys still accepted for lookups during rotation. |

To rotate, set the new key as current and move the old one into `VITA_SSN_INDEX_PREVIOUS_KEYS`. Old rows keep working until the seasonal purge removes them. Threat model: `docs/2026-12-25-carryforward-threat-model.md`.

## 2026 rule on refunded credits

T.D. 10064 changes who receives the refunded part of four credits on 2026 returns. Two lawsuits ask a court to pause it.

| Variable | Meaning |
| --- | --- |
| `VITA_REFUNDED_CREDIT_RULE` | `in_force` (also when unset) applies Schedule 3-A. `paused` turns it off: no amount changes and no question is asked. Any other value is refused. |

## Standards

`docs/2026-12-25-standards.md` lists the standards this build follows, which of them a test or CI job checks today, and which are not yet checked.

## Boundaries

- Practice data only. No real taxpayer information.
- No IRS transmission. The transmission code in this app is incomplete: it has no SOAP envelope, WS-Security or client certificate.
- Return data is deleted when a site's filing season ends.
