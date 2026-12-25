# Handoff: where stage 5 stands (2026-12-25)

For a fresh session. Repository `Nash0984/vita-tax-preparation`, working copy `/home/user/vita-tax-preparation`.

## Rules that still apply

- Practice data only. No real taxpayer information. No secrets in code. No IRS transmission.
- Every PR is a draft. Do not merge. Do not push to a source repository. Do not touch `graham-oneill-website`.
- Branch each piece from current main. Do not stack PRs.
- Run typecheck, build and tests as a non-root user before every push and read the exit codes. A `tester` user owns the checkout for that: `runuser -u tester -- env PATH=$PATH:/usr/lib/postgresql/16/bin HOME=/home/tester CI=true pnpm typecheck` (and `build`, `test`). Run `chown -R tester .` first. Install with `CI=true pnpm install --frozen-lockfile`.
- Write findings as dated notes in `docs/`. After each stage send the parent session a short report: what is done, test counts, what is left, decisions needed.
- Assumptions to repeat in every report: TY2025; jurisdictions federal plus Maryland plus Pennsylvania; written training tracks in place of videos. The app is not full featured.

## Done and merged on main

Stages 1 to 4 (failing tests fixed, IEE characterization tests, Form 8879 ceremony, SoD fail-closed, PA-40, citations, MeF resiliency, estimate and EITC pages, onboarding, approved answers, intake interview, returning-client carryforward with SSN blind index, review queue filters). CI with six checks (`typecheck`, `build`, `test`, `test-discovery`, `audit`, `secret-scan`). `zod` 4. Grouped Dependabot with reasoned ignores. CTC earned-income limit as a sourced parameter, marked unverified.

## Open now

| Item | State |
| --- | --- |
| Stage 5a, one privacy filter | Draft PR 20, from main 93e7f39. Local gate passes: typecheck 0, build 0, test 0 (81 files, 1102 pass, 2 skipped). CI result not yet read. |
| Stage 5 remaining pieces | Not started. See below. |
| Owner condition on stage 5 | Tax figures come from `rules-jawn` (`Nash0984/benefit-and-tax-rules`) at a pinned version, so the app keeps no second copy. Model: `qc_platform` `scripts/pin_rules_jawn.ts`. If `rules-jawn` lacks a needed figure, list the gap in the PR and do not copy a value in. Earlier finding to record: 8 of 15 VITA rule records there lack a hashed quote. |

## Stage 5 pieces still to do, each a small draft PR from main

1. Effective-dated parameter queries ("as of" a date). The policy parameters package already resolves a value as of a date (`getIncomeTaxPolicyValueAsOfDate`). Add a read route that returns the parameter in effect on a date with its citation, source and review status, and a clear refusal when none or more than one applies. Attach the pinning to `rules-jawn` here.
2. Missing database returns 503. Source behavior: the Roundtable API answers 503 when `DATABASE_URL` is missing or the database is unreachable, and never falls back to sample data. Add a guard for database-backed routes, map connection errors to 503, and make `/api/health` report degraded.
3. OpenAPI contract: every route in one file, with a test that fails when a route is missing from the file or the file lists a route that does not exist. Routes are mounted in `app/server/app.ts` (`VITA_API_ROUTE_AUTHORIZATION_BINDINGS`, `/api/auth`, `/api/vita` help search, `/api/health`).
4. Docs validator in CI (the Roundtable `validate:gitbook` idea), only if this repository has docs that need it.

The CI test-discovery guard and dependency audit, also on the stage 5 list, are already done.

## Things to know

- Tests that start PostgreSQL need a non-root user. The sandbox runs as root.
- Do not run large `grep` over test logs: failing-route tests print long error logs on purpose.
- The Dependabot PRs for TypeScript 7, `@simplewebauthn` 14, Vite 8 with plugin-react 6 and React types are closed on purpose. Each needs its own planned migration PR.
- Open items for the owner are in `docs/2026-12-25-open-items.md`, `docs/2026-12-25-ci.md` and `docs/2026-12-25-dependabot-review.md`.
- Stop and report after stage 5, before stage 6 (Pub 5838 chapter 5 gates).
