# AGENTS.md

Guidance for AI coding agents working in `vita-tax-preparation`.

## Scope & Safety Boundaries

- **Product identity (owner decision):** This is a real tax filing product: an alternative to TaxSlayer for VITA sites, combined with self-filing like IRS Direct File. Do not call it a practice, demo or training tool in user-facing text or new documentation. Until filing works, say plainly that it cannot send returns yet.
- **Filing boundary:** Agents may build IRS and state transmission code and test it against local mocks. Never use real taxpayer SSNs or ITINs, never commit credentials or certificates, and never contact a live or test agency endpoint without the owner's explicit instruction. Keep `demoGuards.ts`, `integrationGuard.ts` and the live-data gate fail-closed.
- **Authorization invariants:** Keep tenant isolation, owner-only taxpayer artifacts (IRC 7216 consents, signatures, 2026 client answers), separation of duties (`reviewer !== preparer`), and fail-closed audit persistence intact.
- **Unassigned intake policy (owner decision):** `app/server/intake/intakeAccess.ts` currently permits same-tenant staff (`vita_preparer`, `vita_quality_reviewer`, `vita_site_coordinator`, `admin`) to read unassigned intakes (asserted by `app/tests/integration/intakeAccess.test.ts`). Do not change this policy without explicit owner sign-off.
- **Accessibility statement claim:** Do not alter the WCAG 2.1 AA conformance wording in `app/source/pages/legal/AccessibilityStatement.tsx`.
- **Immutable migrations:** Never edit existing SQL files `0000`–`0016` — SHA-256 checksums are pinned in `_migration_runner_history`.

## Toolchain & Verification

- Use **Node 26**, **pnpm 10.28.0**, **PostgreSQL 16** (`initdb`/`pg_ctl` on PATH or under `/usr/lib/postgresql/*/bin`), and `xmllint` (`libxml2-utils`).
- Full local gate:
  ```bash
  ./scripts/verify.sh
  ```
  Runs `typecheck`, `test:scripts`, `check:test-discovery`, `check:audit-exceptions`, `build`, the full Vitest suite (including disposable PostgreSQL integration tests), and `pnpm audit --audit-level=high`.
- Additional frontend checks:
  - `npx -y modern-web-guidance@latest legacy-scan app/source --json`
  - `pnpm --filter ./app run audit:accessibility`

## PostgreSQL, Migrations & RLS Rules

- `app/server/platform/databaseConfig.ts`: keep `options: '-c search_path=jawn_vita_efile_diy,pg_catalog'` verbatim (`databaseUrlContract.test.ts` asserts exact equality). Add timeouts and pool bounds as top-level `PoolConfig` fields.
- `app/server/platform/db.ts`: use `withTenantDatabaseContext(tenantId, fn, { isolated: true })` only when a fresh committed transaction is required (post-rollback denial audits, pre-stream download audits, blocked outbound integration audits). Default calls reuse an active same-tenant transaction. Always pass `destroyClient` to `client.release(destroyClient)` if `BEGIN`/setup or `ROLLBACK` fails.
- New migrations must:
  1. Never use `CREATE INDEX CONCURRENTLY` (`app/server/migrate.ts` wraps each migration in a transaction).
  2. Include `-- compat-ok: <reason >= 10 chars>` when using statements flagged by `app/support/migrationCompat.ts` (`CREATE UNIQUE INDEX`, `ADD CONSTRAINT`, `TRUNCATE`/`REVOKE TRUNCATE`, etc.).
  3. Wrap `current_setting(...)` in `(SELECT ...)` inside RLS policies so PostgreSQL caches GUC reads as an initPlan.
  4. Be registered in **both** `app/server/migrationLedger.ts` (`VITA_MIGRATION_IDS`) and `app/tests/services/taxpayerDocumentsMigration.test.ts`.
  5. Be covered in `assertTenantRlsCoverage()` in `app/server/platform/db.ts` (keeping `assertVitaSchemaEvidence` backward-compatible with `startupBoundary.test.ts`).

## Frontend CSS, Accessibility & Testing Contracts

- `contrast.test.ts`: Keep `ui-lite.css` and `post-filing.css` flat (no CSS nesting). Do not use `oklch()`, `color-mix()`, or system color keywords (`Canvas`, `CanvasText`, `ButtonText`) in `color:`/`background:`/`background-color:` — restrict `@media (forced-colors: active)` overrides to border/outline/text-decoration. Any `:visited` rule with light `color:` must declare `background:` in the same rule.
- `focusStyles.test.ts`: Keep `:focus-visible { ... outline: 4px solid ... outline-offset: 2px }` and literal `a:visited { ... color: #54278f }`.
- `reflowStyles.test.ts`: Keep `.ui-card` reflow properties (`min-width: 0`, `max-width: 100%`, `overflow-x: auto`, `position: relative`) and avoid `minmax(<px>, 1fr)` in `VitaSiteAdmin.tsx`.
- `printStyles.test.ts`: Preserve `@page` and `@media print` rules.
- `taxDocumentPrivacy.browser.spec.ts`: Playwright strict mode expects a single `role="status"` on `/documents` — do not add `role="status"` to global route announcers or individual toast items.
- `accessibility.dom.test.ts`: Keep literal `'/path':` keys in `App.tsx` route maps.
- Preserve 1-arg `api.get(...)` calls in components covered by strict 1-arg mock assertions (`carryforward`, `rejectNotices`, `prepare`, `practiceBanner`, `paEstimate`, `vitaTools`, `loginDemo`, `answers`).

## Matched Skills

- Backend/Security: `cloudflare/security-audit-skill`, `getsentry/skills` (`security-review`, `gha-security-review`, `find-bugs`)
- Database/RLS: `supabase-postgres-best-practices`
- Runtime/Hosting: `use-railway`
- Frontend/UX/A11y: `modern-web-guidance`, `react-best-practices`, `a11y-debugging`, `cookie-debugging`
- Repo/CI: `github`
