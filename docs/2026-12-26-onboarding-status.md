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

## Owner-gated decisions and next items

1. **Review and merge follow-up draft PRs** (PR #102 and the website incorporation docs PR) after GitHub Actions passes.
2. **Custom subdomain & website links:** attach `vita.appliedpolicysystems.com` on Railway (`vita-demo`) with a Cloudflare **DNS only (gray cloud)** CNAME, then apply the edits in `docs/2026-12-26-website-incorporation.md` in `Nash0984/apsllccode` and `Nash0984/graham-oneill-website`.
3. **GitHub branch protection:** `main` currently has no branch protection rule (HTTP 404). Require the 6 CI checks (`typecheck`, `test-discovery`, `audit`, `test`, `secret-scan`, `build`).
4. **Railway `Wait for CI` & Check 6:** toggle `checkSuites` (`Wait for CI`) to `on` on `vita-demo` (confirmed `false` on `ad4e635b`), and confirm Check 6 (generated secrets persist across redeploy).
5. **Form 8879 (Rev. December 2026):** compare `app/server/vita/ceremony/form8879.ts` declaration text (currently labeled `Rev. 2024`) against the final IRS PDF before 2026 signing.
6. **Tax citations & parameter review:** resolve statutory citation conflicts C1–C4 (`docs/2026-12-25-source-conflict-register.md`) and verify `reviewStatus: unverified` parameters against primary IRS/state PDFs.
7. **External 2026 releases (blocked until published):** final Schedule 3-A and Form 1040 / Schedule 8812 instructions, 2026 PA-40 booklet and Schedule SP, 2026 Maryland resident booklet (resolve standard deduction discrepancy), and 2026 IRS MeF schema + production date.
8. **Recheck date:** `app/shared/refundedCreditRule.ts` expires for re-verification after `2027-01-04` (hearing scheduled in *LULAC v. IRS*).
9. **Stage 7 & compliance:** site-specific season-end purge scheduling (`purgeExpiredCeremonies`, `purgeExpiredCarryforward`, `purgeExpiredClientAnswers`), approved help-center answers backlog (`docs/2026-12-25-open-items.md` #8), and manual screen-reader/keyboard WCAG 2.2 AA testing (`docs/2026-12-25-accessibility-checks.md`).
10. **Planned dependency migrations:** TypeScript 7, Vite 8 + `@vitejs/plugin-react` 6, `@simplewebauthn` 14 (browser + server together), and `@types/react` / `@types/react-dom` 19.3 (`docs/2026-12-25-dependabot-review.md`).
11. **Optional follow-up:** add `typescript: "catalog:"` to `lib/document-security/package.json` `devDependencies` (if desired) and enable an optional non-blocking IRS MeF XSD validation CI job.
