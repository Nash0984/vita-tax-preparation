# VITA Tax Preparation App (`app/`)

Standalone VITA (Volunteer Income Tax Assistance) tax preparation application for volunteer tax preparation sites: taxpayer intake, preparer and reviewer work, consent and signature, site and volunteer administration, and an e-file queue.

> **Practice data only — no IRS transmission.** This application uses practice data only and does not transmit to the IRS. For repository-wide status, verification results, CI checks, and operational boundaries, see the [root `README.md`](../README.md).
>
> Live Railway hosting: <https://vita.appliedpolicysystems.com>

## Overview

This directory (`app/`) contains the `@workspace/jawn_vita_efile_diy` Express, Drizzle, and React application within the standalone [`Nash0984/vita-tax-preparation`](https://github.com/Nash0984/vita-tax-preparation) repository. It imports two workspace libraries from the repository root:

- `lib/document-security/` (`@workspace/document-security`)
- `lib/policy-parameters/` (`@workspace/policy-parameters`)

## Features

### Tax Calculation Engine

- Federal tax calculations (Form 1040), including tax year 2025 and 2026 line-by-line calculations (with Schedule 3-A marked draft and encrypted client answers)
- State tax calculations:
  - Maryland (Form 502) wired into the filing flow
  - Pennsylvania (PA-40) draft calculation and XML download screen
- EITC (Earned Income Tax Credit)
- CTC (Child Tax Credit)
- Education credits (Form 8863)
- Self-employment tax (Schedule C)
- Progressive tax brackets

### E-Filing Infrastructure

- IRS MeF-compliant XML generation
- Maryland iFile format support
- Pennsylvania PA-40 draft XML download
- E-file queue management with status tracking
- Validation and retry logic

### VITA Workflow

- Intake workflow state machine
- Form 8879 e-signature ceremony (Rev. December 2026 declaration) and routes
- Pub 5838 chapter 5–6 quality review gates
- Returning-client carryforward blind index API and `/carryforward` screen
- Stage 7 site season-end retention purge scheduling (`vita_sites.season_ends_at`, `ops:seasonal-purge`, `POST /api/admin/seasonal-purge`)
- Identity verification
- Certification tracking for volunteers
- SLA breach monitoring
- Document ingestion and search
- 15 plain-language IRS/PA/MD-sourced help-center answers

## Directory Structure

```
app/
├── compliance/             # Compliance documentation
├── docs/                   # App-level documentation
├── integrations/
│   └── state/schema/xsd/   # State XML schemas
├── migrations/             # Authoritative PostgreSQL baseline migration
├── scripts/                # Build, audit, and ops scripts
├── server/
│   ├── identity/           # Authentication + authorization
│   ├── intake/             # Intake workflow, storage, search, verification
│   ├── filing/             # Returns, consent, e-file transmission
│   ├── tax/                # Tax rules, generators, statutory sources
│   ├── compliance/         # Audit and retention
│   ├── platform/           # DB, logger, errors, tenant, integration guard
│   ├── app.ts              # Composition root
│   └── index.ts            # Composition root
├── shared/                 # Shared types and schema
├── source/                 # Frontend React application (pages, components)
├── support/                # Extracted workspace helpers (migrationHistory, migrationOwnerRole, disposable Postgres helper)
└── tests/                  # Unit, integration, and e2e test suites
```

## Getting Started

Installation is managed by the root pnpm workspace and `pnpm-lock.yaml`; there is no package-local lockfile.

```bash
pnpm install --frozen-lockfile
JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL='postgresql://<migration-authority-login>:…@<host>:5432/jawn_vita_efile_diy' \
  pnpm --filter @workspace/jawn_vita_efile_diy run db:migrate
pnpm --filter @workspace/jawn_vita_efile_diy run dev
```

### Build & Run (Production)

```bash
pnpm --filter @workspace/jawn_vita_efile_diy run build
pnpm --filter @workspace/jawn_vita_efile_diy run start
```

### Verified Scripts (`app/package.json`)

| Script | Command |
| --- | --- |
| `dev` | `tsx server/developmentPreview.ts` |
| `build` | `vite build && tsc -p tsconfig.server.json --noEmit && pnpm run build:server` |
| `build:server` | `node scripts/build-server.mjs` |
| `start` | `node dist/server/index.js` |
| `typecheck` | `pnpm run check:types` |
| `check:types` | `tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `test` | `tsx --test` (unit files listed in `app/package.json`) `&& vitest run` |
| `test:browser:documents` | `playwright test --config playwright.config.ts` |
| `test:watch` | `vitest` |
| `audit:accessibility` | `tsx scripts/accessibility-audit.ts` |
| `ops:post-filing-backup-rehearsal` | `tsx scripts/post-filing-backup-rehearsal.ts` |
| `ops:seasonal-purge` | `tsx scripts/seasonal-purge.ts` |
| `db:migrate` | `tsx server/migrate.ts` |
| `db:provision` | `tsx server/provisionRuntimeRole.ts` |
| `db:baseline-checksum:update` | `tsx server/update-baseline-checksum.ts` |

From the repository root, you can also run:

```bash
./scripts/verify.sh --fast   # typecheck, script tests, test discovery, audit exceptions
./scripts/verify.sh          # full: also runs build, full test suite, and pnpm audit
```

## Database Migrations & Accounts

The product has one authoritative forward migration: `migrations/0000_jawn_vita_efile_diy_baseline.sql`. It contains the complete, deterministically ordered SQL history, including schema objects, reference data, security policies, grants, triggers, functions, and constraints.

PostgreSQL accounts (roles) belong to the whole database server, not to one database. A database administrator creates them once before the first `db:migrate`. Migrations change the schema only and never create or change an account. Replace `<migration-authority-login>` with the migration login your deployment uses; the runner refuses the two product roles as that login.

```sql
CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE;
CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
CREATE ROLE "<migration-authority-login>" LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE jawn_vita_efile_diy_migrations;
GRANT CREATE ON DATABASE jawn_vita_efile_diy TO jawn_vita_efile_diy_migrations;
```

If an existing database applied `0000_jawn_vita_efile_diy_baseline` before these account statements moved out of it, run once with `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL`:

```bash
pnpm --filter @workspace/jawn_vita_efile_diy run db:baseline-checksum:update
```

`db:migrate` requires `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL` targeting `jawn_vita_efile_diy` with a migration-authority login; it never falls back to the runtime URL. Application startup takes discrete `JAWN_VITA_EFILE_DIY_DB_HOST`, `JAWN_VITA_EFILE_DIY_DB_PORT`, `JAWN_VITA_EFILE_DIY_DB_NAME`, `JAWN_VITA_EFILE_DIY_DB_USER`, and `JAWN_VITA_EFILE_DIY_DB_PASSWORD` settings.

## Testing

```bash
pnpm --filter @workspace/jawn_vita_efile_diy run test
pnpm --filter @workspace/jawn_vita_efile_diy run typecheck
```

### IRS Schema Tests

Two tests in `app/tests/integration/form1040-mef-amounts.test.ts` validate output against the official IRS TY2025 schemas. IRS distributes Form 1040 MeF XSD bundles exclusively through authenticated IRS e-Services SOR mailboxes, so both tests skip with a stated reason until pointed at a local copy:

```bash
VITA_TY2025_MEF_SCHEMA_DIR=/path/to/unzipped/bundle pnpm exec vitest run tests/integration/form1040-mef-amounts.test.ts
```

## API Contract & Authorization Highlights

Every error response uses `{ error: { code, message, requestId? } }`.

- **Return authorization:** Every return-scoped action is guarded by `server/filing/returnAccess.ts` (`authorizeReturn`), enforcing tenant isolation (cross-tenant → `404`), taxpayer ownership (non-owner → `404`), and role membership (`403`).
- **Signer-identity enforcement:** Taxpayer e-file consent and taxpayer signatures can be created only by the authenticated owning taxpayer. `POST /api/consent` refuses every consent type except `irs_efile` once the completed return has been provided to the taxpayer for signature (26 CFR 301.7216-3(b)(2)).
- **Retention tenant scoping:** Every retention operation (`purge`, `setLegalHold`, `sweepExpired`) requires a `tenantId` predicate.
- **Concurrency-safe audit chain:** `recordAudit` serializes appends per tenant (in-process mutex plus `pg_advisory_xact_lock` in PostgreSQL transactions) with a monotonic `seq` column.

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `jawn_vita_efile_diy_port` | HTTP port for the server (falls back to `PORT`, then `3004`). |
| `JAWN_VITA_EFILE_DIY_DB_HOST` | PostgreSQL hostname or IP address. |
| `JAWN_VITA_EFILE_DIY_DB_PORT` | PostgreSQL TCP port (`1`–`65535`). |
| `JAWN_VITA_EFILE_DIY_DB_NAME` | Must be `jawn_vita_efile_diy`. |
| `JAWN_VITA_EFILE_DIY_DB_USER` | Must be `jawn_vita_efile_diy_runtime`. |
| `JAWN_VITA_EFILE_DIY_DB_PASSWORD` | Plain password for the restricted runtime login. |
| `JAWN_VITA_EFILE_DIY_DB_SSL_MODE` | Optional. Defaults to verified TLS for remote hosts; `disable` accepted only for local PostgreSQL. |
| `JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL` | Separate full PostgreSQL migration URL used only by `db:migrate`. |
| `jawn_vita_efile_diy_session_secret` | Session encryption/signing secret (falls back to `SESSION_SECRET`). |
| `jawn_vita_efile_diy_mef_endpoint` | HTTPS filing-bridge endpoint (host added to outbound allowlist). |
| `jawn_vita_efile_diy_mef_efin` | Six-digit EFIN assigned by the IRS (synthetic EFIN for local fixtures only). |
| `jawn_vita_efile_diy_mef_software_id` | Eight-digit software identifier assigned by the IRS. |
| `jawn_vita_efile_diy_audit_hmac_key` / `AUDIT_HMAC_KEY` | Key for the audit HMAC chain. Required at boot. |
| `AUDIT_HMAC_KEY` / `jawn_vita_efile_diy_signature_key` | Key for HMAC electronic-signature capture and verification. |
| `VITA_PIN_KEY_ID` / `VITA_PIN_KEY` | AES-256-GCM envelope key id and 32-byte base64 key encrypting the Form 8879 ERO PIN and 2026 client-only answers. |
| `VITA_SSN_INDEX_KEY_ID` / `VITA_SSN_INDEX_KEY` | Key id and 32+ byte base64 key for the HMAC-SHA-256 returning-client blind index (optional `VITA_SSN_INDEX_PREVIOUS_KEYS` JSON for rotation). |
| `VITA_REFUNDED_CREDIT_RULE` | `in_force` (default when unset) applies Schedule 3-A on 2026 returns; `paused` turns it off. |
| `VITA_SEASONAL_PURGE_INTERVAL_MINUTES` | Optional periodic interval for Stage 7 seasonal retention purges. |
| `VITA_TY2025_MEF_SCHEMA_DIR` | Root of unpacked IRS TY2025 MeF XSD bundle for local schema tests. |
| `VITA_TY2025_OFFICIAL_RETURN_XSD` | Optional full path to `Return1040.xsd`. |
| `VITA_SCHEMA_ROOT` | Folder holding `integrations/state/schema/xsd/` for PA-40 XML validation. |
| `SENTRY_DSN` | Optional DSN for a self-hosted GlitchTip instance inside the agency's FedRAMP Moderate (or higher) boundary. |

## Security & Compliance Controls

- **FTI redaction (defense-in-depth):** Logging flows through `server/platform/logger.service.ts`, redacting denylisted keys and masking SSN-like patterns before output; the same routine runs over audit details payloads.
- **Boundary-safe crash reporting:** When `SENTRY_DSN` is set, `server/platform/errorHandler.ts` reports 5xx errors only to a self-hosted GlitchTip instance using a strict allowlist of fields.
- **Tamper-evident audit trail:** `server/compliance/audit.ts` maintains a per-tenant SHA-256 hash chain over events.
- **Separation of duties (SoD):** Quality review by the preparer is rejected (`SOD_VIOLATION`) and audited.
- **E-file queue gating:** Requires consent, taxpayer signature, preparer attestation, and independent quality review.
- **Outbound integration allowlist:** `server/platform/integrationGuard.ts` wraps global `fetch`.
- **Retention:** 7-year retention with legal-hold support and approver-gated purge (`server/compliance/retention.service.ts`), plus Stage 7 seasonal retention purge scheduling.

See `compliance/FTI_DATA_FLOW_AND_RETENTION_REVIEW.md` for the full FTI data-flow and retention review.

## License

MIT — see the repository [`LICENSE`](../LICENSE) and `app/package.json`.
