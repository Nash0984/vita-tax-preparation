# VITA E-File Application

Standalone VITA (Volunteer Income Tax Assistance) Tax Preparation and E-Filing Platform.

## Overview

This application provides a complete tax preparation and e-filing solution for low-to-moderate income households, extracted from the JAWN platform.

## Features

### Tax Calculation Engine

- Federal tax calculations (Form 1040)
- State tax calculation: Maryland (Form 502) is wired into the filing flow. A Pennsylvania PA-40 generator exists and is not wired yet
- EITC (Earned Income Tax Credit)
- CTC (Child Tax Credit)
- Education credits (Form 8863)
- Self-employment tax (Schedule C)
- Progressive tax brackets

### E-Filing Infrastructure

- IRS MeF-compliant XML generation
- Maryland iFile format support (the only state format wired today)
- E-file queue management with status tracking
- Validation and retry logic

### VITA Workflow

- Intake workflow state machine
- Identity verification
- Certification tracking for volunteers
- SLA breach monitoring
- Document ingestion and search

## API Contract

The client and server share one canonical contract. Every response error uses
the envelope `{ error: { code, message, requestId? } }`.

| Method & Path                                | Description                                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/auth/login`                       | `{username,password}` → `{user:{id,username,role,tenantId}}`                                                                                                                         |
| `POST /api/auth/logout`                      | End the session                                                                                                                                                                      |
| `GET /api/auth/me`                           | → `{user}` (401 when not signed in)                                                                                                                                                  |
| `GET /api/auth/password-policy`              | Public. → minimum, maximum, default, floor and ceiling password lengths, for form hints                                                                                              |
| `GET /api/auth/password-policy/manage`       | Admin with passkey. Same numbers plus `canEdit` (true for the platform owner only)                                                                                                   |
| `PUT /api/auth/password-policy`              | Platform owner only. `{minimumLength}` (whole number 6 to 64) → new policy. Audited; applies to new passwords only                                                                   |
| `GET /api/returns`                           | → `{returns:[...]}` (taxpayer: only own; staff: tenant-scoped)                                                                                                                       |
| `POST /api/returns`                          | Create a return (staff roles) → `{return}`                                                                                                                                           |
| `GET /api/returns/:id`                       | → `{return}` (authorized)                                                                                                                                                            |
| `PATCH /api/returns/:id`                     | Update a return (staff roles)                                                                                                                                                        |
| `POST /api/returns/:id/calculate`            | Run the tax engine and persist results → `{return, calculation}`                                                                                                                     |
| `POST /api/consent`                          | `{returnId, consentType:"irs_efile", formVersion, agreed:true}` → `{consent}`                                                                                                        |
| `POST /api/signature`                        | `{returnId, signerRole, signatureMethod:"typed_name", typedName}` → `{signature}` (server derives the document hash from the stored return; the client never sends document content) |
| `POST /api/attestation`                      | Preparer attestation `{returnId, attestationText}`                                                                                                                                   |
| `POST /api/quality-review`                   | Independent review `{returnId}` (422 `SOD_VIOLATION` if reviewer === preparer)                                                                                                       |
| `GET /api/:returnId/readiness`               | E-file readiness gate status                                                                                                                                                         |
| `POST /api/efile/:returnId/submit`           | Queue for transmission (SoD + readiness gated)                                                                                                                                       |
| `GET /api/efile/:returnId/status`            | → `{status, rejectCode?, rejectReason?, retryCount, attempts:[...]}`                                                                                                                 |
| `POST /api/efile/:returnId/retry`            | Retry — transient failures only                                                                                                                                                      |
| `POST /api/efile/:returnId/correct`          | `{reason}` → `{amendedReturnId}`                                                                                                                                                     |
| `GET /api/admin/audit/reconstruct/:returnId` | → `{events:[...], chainValid}`                                                                                                                                                       |

### Return authorization

Every return-scoped action is guarded by `server/filing/returnAccess.ts`
(`authorizeReturn`), the single choke point that loads the return, enforces
tenant isolation (cross-tenant → 404, never leaking existence), enforces
taxpayer ownership (non-owner → 404), and role membership (403). Denied attempts
are audited. Services receive the already-authorized return / tenant id, so they
cannot be driven with an unscoped caller-controlled id.

### Signer-identity enforcement (no artifact forgery)

Taxpayer e-file consent and taxpayer signatures are taxpayer artifacts and can be
created ONLY by the authenticated OWNING taxpayer (`req.user.role === 'taxpayer'
&& return.taxpayerUserId === req.user.id`) — staff cannot manufacture them
(403, audited `VITA_CONSENT_FORGERY_DENIED` / `VITA_SIGNATURE_FORGERY_DENIED`).
`signerRole:'preparer'` signatures are staff-only. Identity is always taken from
`req.user`, never from the submitted `signerRole`/name strings, and the persisted
`signerUserId` is the real authenticated signer. `assertReadyForQueue` validates
IDENTITY, not mere existence: the consent must be `irs_efile` AND authored by the
return owner, and the taxpayer signature must be signed by that owner, so
forged/legacy artifacts with mismatched userIds cannot satisfy readiness.

`POST /api/consent` refuses every consent type except `irs_efile` once the
completed return has ever been given to the taxpayer for signature (26 CFR
301.7216-3(b)(2)). Workflow states can move backward, so the check reads
recorded facts that are never cleared: the return's `efileStatus` has left
`draft`, a quality review is recorded (`ero_attestations.reviewed_at`), or a
taxpayer or spouse signature record exists. An intake session at
`review_signature_requested` also counts. A linked intake session that cannot be
loaded refuses the consent. The response is 403 `FORBIDDEN` and the denial is
audited as `VITA_CONSENT_REQUEST_AFTER_RETURN_PROVIDED_DENIED`.

Owner decision: (b)(2) names consent for solicitation of business unrelated to
tax return preparation. This guard is stricter. It refuses every `use` and
`disclosure` consent after that point, including `benefits_cross_enrollment`.

### Retention tenant scoping

Every retention operation (`purge`, `setLegalHold`, `sweepExpired`) requires a
`tenantId` and includes a tenant predicate in every select/update; routes pass
`req.user.tenantId`. Cross-tenant ids are non-enumerating (treated as not-found →
404, no mutation). HTTP-exposed `sweepExpired` operates only within the caller's
tenant; a platform-wide `sweepExpiredAllTenants` exists as an internal-only
function and is never mounted.

### Concurrency-safe audit chain

`recordAudit` serializes appends per tenant (in-process mutex, plus a
`pg_advisory_xact_lock` inside a transaction when a real DB is present) and uses
a monotonic `seq` column to order the hash chain, so concurrent writes cannot
fork it.

## Directory Structure

```
vita-efile-app/
├── server/
│   ├── identity/           # Authentication + authorization
│   ├── intake/             # Intake workflow, storage, search, verification
│   ├── filing/             # Returns, consent, e-file transmission
│   ├── tax/                # Tax rules, generators, statutory sources
│   ├── compliance/         # Audit and retention
│   ├── platform/           # DB, logger, errors, tenant, integration guard
│   ├── app.ts              # Composition root
│   └── index.ts            # Composition root
├── client/
│   └── source/
│       ├── pages/          # Frontend pages
│       │   ├── VitaIntake.tsx
│       │   ├── ConsentSignature.tsx
│       │   └── ...
│       └── components/     # UI components
├── shared/                 # Shared types and schema
└── tests/                  # Test suites
```

## Getting Started

This app is self-contained as a source and runtime product: it has its own
`package.json` and does not import application code from outside
`artifacts/jawn-vita-efile-diy/`. In this repository, installation is owned by the root
pnpm workspace and the root `pnpm-lock.yaml`; there is no package-local
lockfile or independent install authority.

```bash
pnpm install --frozen-lockfile
 JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL='postgresql://<migration-authority-login>:…@<host>:5432/jawn_vita_efile_diy' \
pnpm --filter @workspace/jawn_vita_efile_diy run db:migrate
pnpm --filter @workspace/jawn_vita_efile_diy run dev
```

### Build & run (production)

```bash
pnpm --filter @workspace/jawn_vita_efile_diy run build
pnpm --filter @workspace/jawn_vita_efile_diy run start
```

### Database migrations

The product has one authoritative forward migration:
`migrations/0000_jawn_vita_efile_diy_baseline.sql`. It contains the complete,
deterministically ordered SQL history, including schema objects, reference data,
security policies, grants, triggers, functions, and constraints. The migration
runner discovers this file and records its checksum in the product-local
immutable runner ledger. This file is the greenfield authority produced by the
one-time pre-release squash; no production database was governed by the retired
checksums. The development database was backed up, rebuilt from this baseline,
and had its relevant data restored. From this baseline onward, do not add
compatibility migrations or edit 0000 after it is applied to a supported
environment. Provision production from this baseline and protect any future
data with the deployment backup and restore procedure.

### Database accounts

PostgreSQL accounts (roles) belong to the whole database server, not to one
database. A database administrator creates them once, before the first
`db:migrate`. Migrations change the schema only and never create or change an
account. PostgreSQL 16 lets only a superuser set `SUPERUSER`, and only a role
that has `BYPASSRLS` set `BYPASSRLS`; managed services (Neon, Supabase, Amazon
RDS) give applications no superuser. Run this once as an administrator that
has `CREATEROLE`, then set each login's password separately. Replace
`<migration-authority-login>` with the migration login your deployment uses;
the runner refuses the two product roles as that login.

```sql
CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE;
CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
CREATE ROLE "<migration-authority-login>" LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE jawn_vita_efile_diy_migrations;
GRANT CREATE ON DATABASE jawn_vita_efile_diy TO jawn_vita_efile_diy_migrations;
```

The baseline migration stops with an error when either product role is
missing or has more power than this.

A database that applied `0000_jawn_vita_efile_diy_baseline` before these
account statements moved out of it has the file's old fingerprint (sha256
checksum) in `jawn_vita_efile_diy._migration_runner_history`, and
`db:migrate` refuses it. Run this once, with the
`JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL` described below, before the next
`db:migrate`:

```sh
pnpm --filter @workspace/jawn_vita_efile_diy run db:baseline-checksum:update
```

It changes only that one row, and only when the stored fingerprint is the old
one. It refuses any other value and changes nothing when the row is already
current.

`db:migrate` requires the explicit
`JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL`, which must target the
`jawn_vita_efile_diy` database and authenticate with a migration-authority
login. It never falls back to the runtime URL. The `jawn_vita_efile_diy_runtime`
role is rejected by the migration runner; the migration URL should be supplied
through deployment secrets or another protected environment mechanism.
Application startup takes the endpoint and identity from separate
`JAWN_VITA_EFILE_DIY_DB_HOST`, `JAWN_VITA_EFILE_DIY_DB_PORT`,
`JAWN_VITA_EFILE_DIY_DB_NAME`, and `JAWN_VITA_EFILE_DIY_DB_USER` settings,
plus the plain `JAWN_VITA_EFILE_DIY_DB_PASSWORD` secret. It requires database
`jawn_vita_efile_diy` and role `jawn_vita_efile_diy_runtime`. The PostgreSQL
driver receives separate connection fields; operators do not encode passwords
or enter a URL. Remote connections verify TLS certificates, and plaintext is
allowed only for local PostgreSQL tests. Startup still verifies the effective
database and role before serving traffic. The migration connection remains
separate and is used only by explicit schema-maintenance commands.

## Testing

Tests run with Vitest and require **no network and no database** — services that
need a database are exercised against an in-memory fake DB (`tests/utils/fakeDb.ts`)
installed via `vi.mock('../../server/platform/db')` plus interpretable drizzle operator
mocks (`tests/utils/drizzleOperators.ts`). Outbound MeF calls are stubbed via
`global.fetch`.

```bash
pnpm --filter @workspace/jawn_vita_efile_diy run test
pnpm --filter @workspace/jawn_vita_efile_diy run typecheck
```

Notable coverage:

- `tests/e2e/efileFailureFlow.test.ts` — MeF failure paths: endpoint unset →
  explicit "not configured" error; transient 500/network → retry scheduled with
  exponential backoff + `retryCount` increment + per-attempt rows; retry-cap
  exhaustion → terminal rejection (audited); permanent rejection → `rejectCode`/
  `rejectReason` stored with no auto-retry; correction creates an amended return
  that needs new consent/signature; queue gating refuses returns lacking
  consent/signature/attestation/independent review; SoD (reviewer === preparer)
  rejected + audited; missing preparer fails closed.
- `tests/e2e/auditReconstruction.test.ts` — drives a return through
  prepare → consent → sign → attest → review → transmit-fail → retry → reject →
  correct, then reconstructs the tamper-evident history and asserts events are
  present and ordered, the hash chain verifies, tampering breaks verification,
  and no FTI/SSN leaks into audit rows or logger output.
- `tests/services/logger.redaction.test.ts` — SSN masking, denylisted-key
  redaction, nested/recursive structures.
- `tests/services/integrationGuard.test.ts` — outbound fetch to an unapproved
  host is blocked and audited; the approved MeF host and same-origin requests pass.
- `tests/services/auditConcurrency.test.ts` — ~20 concurrent `recordAudit` calls
  for one tenant produce a single linked chain (no duplicate prevHash, one
  genesis) that reconstructs valid; two tenants stay independent.
- `tests/integration/apiContract.test.ts` — drives the REAL mounted express app
  via supertest across the full canonical surface (login → create → list →
  consent → signature → attest → review → submit → status → retry/correct →
  admin reconstruct), plus negative cases (cross-tenant → 404, taxpayer accessing
  another taxpayer's return → 404, reviewer === preparer → 422, role gate → 403).
- `tests/integration/intakeAccess.test.ts` — verifies the browser intake payload
  is persisted through the canonical `POST /api/intake` contract, while
  cross-tenant and non-owner reads/updates remain non-enumerating and
  tenant-scoped.

## Environment Variables

Runtime uses discrete endpoint and identity settings plus a plain password
secret. No password needs URL encoding. The separate migration connection
continues to use `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL` and is never
derived from runtime credentials. No database URL is required for the unit
test suite.

| Variable                                                | Purpose                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `jawn_vita_efile_diy_port`                              | HTTP port for the server (falls back to `PORT`, then 3004).                                                                                                                                                                                                                                            |
| `JAWN_VITA_EFILE_DIY_DB_HOST`                           | PostgreSQL hostname or IP address.                                                                                                                                                                                                                                                                      |
| `JAWN_VITA_EFILE_DIY_DB_PORT`                           | PostgreSQL TCP port, from 1 through 65535.                                                                                                                                                                                                                                                              |
| `JAWN_VITA_EFILE_DIY_DB_NAME`                           | Must be `jawn_vita_efile_diy`.                                                                                                                                                                                                                                                                          |
| `JAWN_VITA_EFILE_DIY_DB_USER`                           | Must be `jawn_vita_efile_diy_runtime`.                                                                                                                                                                                                                                                                  |
| `JAWN_VITA_EFILE_DIY_DB_PASSWORD`                       | Plain password for the restricted runtime login; use the exact same value configured for that database role.                                                                                                                                                                                           |
| `JAWN_VITA_EFILE_DIY_DB_SSL_MODE`                       | Optional. Defaults to verified TLS for remote hosts; `disable` is accepted only for local PostgreSQL.                                                                                                                                                                                                   |
| `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL`            | Separate full PostgreSQL migration URL on database `jawn_vita_efile_diy`; used only by `db:migrate`.                                                                                                                                                                                                   |
| `jawn_vita_efile_diy_session_secret`                    | Session encryption/signing secret (falls back to `SESSION_SECRET`).                                                                                                                                                                                                                                    |
| `jawn_vita_efile_diy_mef_endpoint` | HTTPS filing-bridge endpoint. Required for sends. Its host is added to the outbound-integration allowlist. |
| `jawn_vita_efile_diy_mef_efin` | Six-digit EFIN assigned to the filer by the IRS. Required for sends; use a synthetic EFIN with a local bridge fixture only. |
| `jawn_vita_efile_diy_mef_software_id` | Eight-digit software identifier assigned by the IRS. It is required in complete TY2025 submission XML; without it, the workflow can still prepare a development review copy. |
| `jawn_vita_efile_diy_audit_hmac_key` / `AUDIT_HMAC_KEY` | Key for the audit HMAC chain. Required at boot.                                                                                                                                                                                                                                                        |
| `AUDIT_HMAC_KEY` / `jawn_vita_efile_diy_signature_key`  | Key for HMAC electronic-signature capture and verification.                                                                                                                                                                                                                                            |
| `SENTRY_DSN`                                            | Optional. DSN of the agency's self-hosted GlitchTip project for server crash reports. Must point inside the agency's FedRAMP Moderate (or higher) boundary, never a commercial cloud. Its host is added to the outbound-integration allowlist. When unset, crash reporting is off and nothing is sent. |

## Security & Compliance Controls

- **FTI redaction (defense-in-depth):** all logging flows through
  `server/platform/logger.service.ts`, which redacts denylisted keys and masks
  SSN-like patterns before anything is written to stdout/stderr. The same
  `redact` routine runs over every audit `details` payload.
- **Crash reports stay inside the agency boundary:** when `SENTRY_DSN` is set,
  `server/platform/errorHandler.ts` sends server errors (5xx) to a GlitchTip
  server that the agency hosts itself, inside its own FedRAMP Moderate (or
  higher) boundary. GlitchTip is open source and accepts the Sentry Node SDK
  (`@sentry/node`) with a DSN. Do not point `SENTRY_DSN` at Sentry's
  commercial cloud or any other outside service, for two reasons:
  - IRC 7216 makes it a disclosure of tax return information to send it to a
    third party without the taxpayer's consent.
  - Where the agency holds Federal Tax Information, IRS Publication 1075 lets
    only FedRAMP Moderate (or higher) clouds hold it
    (<https://www.irs.gov/privacy-disclosure/cloud-computing-environment>).

  Each report is rebuilt from a fixed list of fields before it leaves the
  process: error type, stack frames (file, function, line), request method and
  URL path, and runtime facts. Error messages, request bodies, query strings,
  cookies, headers outside a short safe list, user fields, extra data,
  breadcrumb messages and data, and local variables are dropped. The result
  then runs through the same `redact` routine. Names, EINs, SSNs, bank numbers
  and dollar amounts are not sent. Personal-data collection, tracing and
  request sessions are off in the SDK. The SDK sends with global `fetch`, so
  the outbound-integration allowlist checks every report.

- **Tamper-evident audit trail:** `server/compliance/audit.ts` maintains a
  per-tenant SHA-256 hash chain over each event; `auditReconstruction()` recomputes
  the chain and flags the first broken entry.
- **Separation of duties (SoD):** quality review by the same user who prepared a
  return is rejected (`SOD_VIOLATION`) and audited; lookup failures fail closed.
- **E-file queue gating:** a return cannot be queued for transmission until
  consent, taxpayer signature, preparer attestation, and an independent quality
  review are all present.
- **Outbound integration allowlist:** `server/platform/integrationGuard.ts`
  wraps global `fetch` so only the configured MeF, IEE referral and GlitchTip
  (`SENTRY_DSN`) hosts, plus localhost, are reachable; anything else is
  blocked and logged.
- **Retention:** 7-year retention with legal-hold support and approver-gated
  purge (`server/compliance/retention.service.ts`).

See [`compliance/FTI_DATA_FLOW_AND_RETENTION_REVIEW.md`](compliance/FTI_DATA_FLOW_AND_RETENTION_REVIEW.md)
for the full FTI data-flow and retention review.

## Federal filing bridge and offline verification

This development client is not an IRS MeF A2A client. It sends the signed
Form 1040 XML as the HTTPS request body and sends the preassigned
`X-MeF-Submission-ID` header separately. The bridge would have to carry that
exact ID into the MeF manifest and submission archive name, and return the
corresponding acknowledgement. It must not assign a different ID. The app
keeps the same ID on a retry in the same processing year. The configured EFIN
must also match the originator EFIN in the signed XML.

The tests use `xmllint --nonet` (libxml2). Set `VITA_TY2025_MEF_SCHEMA_DIR`
to the unpacked IRS TY2025 version directory (it contains `Common/` and
`IndividualIncomeTax/`), then run
`vitest run tests/integration/form1040-mef-amounts.test.ts`. This checks selected
amounts from the generated XML against `IRS1040.xsd` and checks the accepted
and rejected TLS fixtures against `Common/efileAttachments.xsd`. It also
validates a complete synthetic wages-only return against `Return1040.xsd`.
To run only the full-document schema check with a direct entry point, use
`VITA_TY2025_OFFICIAL_RETURN_XSD`. Keep the IRS package outside Git.

The complete specimen supplies the IRS software ID, filer name control, and
online self-select PIN data explicitly. Do not derive those fields from a
passkey or insert placeholder values in the application workflow. The
development review/send workflow and its passkey checks remain separate; it
does not collect the IRS PIN data. The v5.4/v5.7 schemas and the reviewed
v3.0 business-rule package cover offline examples; they do not establish IRS
acceptance, validate all schedules, or replace the listed production release.

Filing XML is not the source for reusable calculation data. The shared
calculation result (`server/filing/returnDocumentData.ts`) feeds printable
returns and retains unrounded cents and both tax rates. Review or explanation
features can use that result directly. Keep those fields there even when a
filing schema has no matching element; the TY2025 XML serializer does not send
rates.

Authority: [TY2025 Form 1040 instructions, line 16 and pp. 68–80](https://www.irs.gov/pub/irs-prior/i1040gi--2025.pdf);
[Publication 4164, sections 1.5.6, 5.2 and 5.5 and Exhibit 2](https://www.irs.gov/pub/irs-pdf/p4164.pdf);
[IRS TY2025 MeF releases and effective dates](https://www.irs.gov/tax-professionals/tax-year-2025-modernized-e-file-schema-and-business-rules-for-individual-tax-returns-and-extensions).

## License

Proprietary - Maryland DHS
