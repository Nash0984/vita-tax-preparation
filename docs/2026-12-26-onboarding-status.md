# Onboarding status and owner decisions (2026-12-26)

Snapshot of `Nash0984/vita-tax-preparation` on `main` at `78959c0` (PR #97), with draft PRs opened during onboarding.

## Baseline verification (`main` `78959c0`)

- Local gate (PostgreSQL 16, `xmllint`, Node `v22.23.5`, pnpm `10.28.0`, with `app/node_modules/.bin` on `PATH` for `lib/document-security` typecheck):
  - `pnpm typecheck`: passed across `app`, `lib/document-security`, `lib/policy-parameters`.
  - `pnpm build`: passed.
  - `lib/policy-parameters`: 93/93 passed.
  - `lib/document-security`: 3/3 passed.
  - `app` node tests (`tsx --test`): 23/23 passed.
  - `app` vitest: 2,042 passed, 0 failed, 2 skipped (147 files; 2 IRS TY2025 MeF XSD skips without local bundle).
  - `pnpm test:scripts`: 12/12 passed.
  - `pnpm check:test-discovery`: 161 files (160 run, 1 allowlisted Playwright spec).
  - `pnpm check:audit-exceptions` & `pnpm audit --audit-level=high`: 0 ignored advisories, 0 vulnerabilities.
- Note: `lib/document-security/package.json` runs `tsc --noEmit` without listing `typescript` in its own `devDependencies`. Clean machines without a global `tsc` need `app/node_modules/.bin` on `PATH`.
- GitHub Actions CI on `main`: all 6 checks green (`typecheck`, `build`, `test`, `test-discovery`, `audit`, `secret-scan`).
- Live Railway demo (`https://vita-demo-production.up.railway.app`): verified PostgreSQL 18 + all 15 migrations, startup logs, readiness 200 with OWASP + `noindex` headers, `robots.txt`, all 5 demo personas over HTTPS, and `RateLimit` IP anti-spoofing. See `docs/2026-12-26-railway-demo-settings.md`.

## Draft PRs opened (now merged on `main` at `ba129a9`)

| PR | Branch | Summary |
| --- | --- | --- |
| #98 | `fix/lazy-object-storage-client` | Lazily construct `@google-cloud/storage` client to stop startup deprecation error when `VITA_DOCUMENT_STORAGE=disabled`. Verified clean on live Railway deployment `ad4e635b`. |
| #99 | `feat/prepare-blind-student-disability` | Add `isBlind`, `fullTimeStudent`, and `permanentlyDisabled` checkboxes to `PrepareReturn` and round-trip them in `returnForm.ts`. |
| #100 | `feat/carryforward-staff-screen` | Add accessible `/carryforward` page for returning-client blind-index lookup and intake indexing (`vita_preparer`, `vita_site_coordinator`, `admin`). |
| #101 | `docs/onboarding-status-and-standards` | Refresh `README.md`, `docs/2026-12-25-standards.md`, `docs/2026-12-26-railway-demo-settings.md`, and add this snapshot. |

## Follow-up PRs

- Website incorporation guide: `docs/2026-12-26-website-incorporation.md` (how to link the demo from `AppliedPolicySystems.com` and `GrahamONeill.com` via `https://vita.appliedpolicysystems.com` without iframes or CSP changes).
- PA-40 draft XML download on stored PA-40 records: draft PR #102 (`feat/pa40-xml-download`).

Nothing was merged here, no live Railway or GitHub settings were mutated, and no `reviewStatus` / `approvalStatus` flags were changed.

## Owner-gated decisions and next items (updated 2026-12-27)

1. **Completed on live infrastructure:** `vita.appliedpolicysystems.com` custom domain attached with Cloudflare DNS-only CNAME; GitHub branch protection active on `main` (6 required checks); GitHub Dependabot vulnerability alerts enabled (`204 No Content`); Railway WebAuthn RP ID/Origin set explicitly to `vita.appliedpolicysystems.com` (`skipDeploys: true`).
2. **Completed in `feat/post-onboarding-next-steps`:** Form 8879 declaration updated verbatim to `Rev. December 2026`; PA/MD statutory conflicts `C1`–`C4` resolved (`72 P.S. §§ 7302, 7304, 8701-F`, `MD Tax-General §§ 10-704, 10-751`); all 19 `unverified` policy parameters verified with SHA-256 hashes; Stage 7 `vita_sites.season_ends_at` purge scheduling added (`0015_site_season_end.sql`); 10 new IRS/PA/MD-sourced help-center answers added (total 15); `typescript: "catalog:"` added to `lib/document-security/package.json`; `@types/react` / `@types/react-dom` bumped to 19.3.x; optional non-blocking `mef-xsd` job added to CI.
3. **Sibling website PRs opened:** `Nash0984/apsllccode` and `Nash0984/graham-oneill-website` on `feat/add-vita-practice-site`.
4. **Remaining manual Railway toggle:** enable `Wait for CI` (`checkSuites: true`) on `vita-demo` in the Railway dashboard (Settings -> Source -> Wait for CI); verify Check 6 (generated secrets persist across redeploy).
5. **External 2026 releases (blocked until published):** final Schedule 3-A and Form 1040 / Schedule 8812 instructions, 2026 PA-40 booklet and Schedule SP, 2026 Maryland resident booklet (resolve standard deduction discrepancy), and 2026 IRS MeF schema + production date (via IRS e-Services SOR mailbox).
6. **Recheck date:** `app/shared/refundedCreditRule.ts` expires for re-verification after `2027-01-04` (hearing scheduled in *LULAC v. IRS*).
7. **Remaining manual testing & migrations:** manual screen-reader/keyboard WCAG 2.2 AA testing (`docs/2026-12-25-accessibility-checks.md`) and planned major dependency migrations (TypeScript 7, Vite 8 + `@vitejs/plugin-react` 6, `@simplewebauthn` 14; see `docs/2026-12-25-dependabot-review.md`).
