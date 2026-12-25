# Handoff: where stage 5 stands (2026-12-25)

For a fresh session. Repository `Nash0984/vita-tax-preparation`, working copy `/home/user/vita-tax-preparation`.

## Rules that still apply

- Practice data only. No real taxpayer information. No secrets in code. No IRS transmission.
- Every PR is a draft. Do not merge. Do not push to a source repository. Do not touch `graham-oneill-website`.
- Branch each piece from current main. Do not stack PRs.
- Run typecheck, build and tests as a non-root user before every push and read the exit codes. A `tester` user owns the checkout for that: `runuser -u tester -- env PATH=$PATH:/usr/lib/postgresql/16/bin HOME=/home/tester CI=true pnpm typecheck` (and `build`, `test`). Run `chown -R tester .` first. Install with `CI=true pnpm install --frozen-lockfile`.
- Write findings as dated notes in `docs/`. After each stage send the parent session a short report: what is done, test counts, what is left, decisions needed.
- Assumptions to repeat in every report: TY2025; jurisdictions federal plus Maryland plus Pennsylvania, with Maryland one of several; written training tracks in place of videos. These are unconfirmed. The app is not full featured and that is not a goal.

## Done and merged on main

Stages 1 to 4 (failing tests fixed, IEE characterization tests, Form 8879 ceremony, SoD fail-closed, PA-40, citations, MeF resiliency, estimate and EITC pages, onboarding, approved answers, intake interview, returning-client carryforward with SSN blind index, review queue filters). CI with six checks (`typecheck`, `build`, `test`, `test-discovery`, `audit`, `secret-scan`). `zod` 4. Grouped Dependabot with reasoned ignores. CTC earned-income limit as a sourced parameter, marked unverified.

## Open now

| Item | State |
| --- | --- |
| Stage 5a, one privacy filter | Draft PR 20, from main 93e7f39. All 6 CI checks pass. |
| This handoff note | Draft PR 21, docs only. |
| Rest of stage 5 | Not started. See the owner's instructions below. |

## Owner instructions for stage 5 (latest, 2026-12-25, through the parent session)

Scope: federal, Maryland and Pennsylvania. Maryland stays one jurisdiction among several, and the app is not a full featured product. Small draft PRs from current main, no merging, typecheck and tests before every push. Stop and report after stage 5.

1. Keep `lib/policy-parameters` as the source. Do not pin to `rules-jawn` yet, it has no published release. Add to each parameter value: a source citation to a specific code section, a publication date, effective-from and effective-to dates, and a lookup by date. Tests come first, in table form, one row for each date boundary.
2. Source-conflict register in `docs/` for the open Pennsylvania and Maryland citation conflicts: 72 P.S. 7307 against 7302, 7307.7 against 7314, MD 10-701 and 10-751 (see `docs/2026-12-25-open-items.md`, item 1). Each entry lists the sources, the readings, the reading the app takes and the tests that pin it. Keep them labelled unapproved.
3. Then the Roundtable practices: the shared privacy filter (done, PR 20), 503 when the database is missing, an OpenAPI contract with a parity test, and a docs validator in CI only if this repository has docs that need it.
4. As a note for later only, not a condition: in the PR list the `rules-jawn` figures a later pin would need, and record that 8 of 15 VITA rule records there lack a hashed quote. No pin and no copied values now.
5. Maryland must not be the example or default jurisdiction in public tools and sample cases. Keep the Maryland code as it is.

Details for piece 1: `getIncomeTaxPolicyValueAsOfDate(key, jurisdiction, asOfDate, unit)` in `lib/policy-parameters/source/parameterAuthority.ts` already resolves one approved record by date and fails closed on none or many. Records carry `effectiveFrom`, `effectiveThrough`, `citation`, `sourceUrl` and optional `sourceEvidence` (hash, quotes, `reviewStatus`). Missing: a publication date field, a way to read the record itself (not only the value), and a read route.

## Where Maryland is the only jurisdiction, the default or the sample (from the code, 2026-12-25, nothing built)

| Place | What it does |
| --- | --- |
| `server/tax/policyEngineTaxCalculation.ts` | `SUPPORTED_STATE = 'MD'`. The tax engine handles Maryland only. A county is required. |
| `server/vita/tools/estimate.ts`, `VitaCalculator.tsx` | The federal estimate requires `marylandCounty`, and the page shows a Maryland county list. |
| `server/vita/tools/vitaTools.routes.ts` | `GET /api/vita/maryland-counties`. |
| `server/tax/authority/programs/maryland/...` | The rules engine, worksheets and county tables live under the Maryland program. Federal calculation runs inside it. |
| `server/filing/returns.routes.ts`, `returnDocumentData.ts`, `eFileQueueService.ts` | A filing is one federal return plus one Maryland return (Form 502, `jurisdictionCode: 'MD'`). |
| `shared/schema.ts` | Table `maryland_tax_returns`. No table for a Pennsylvania return. |
| `server/tax/form502Generator.ts`, `form502XmlGenerator.ts` | Maryland Form 502 output only. |
| `server/intake/taxpayerDocuments.routes.ts` | `returnType` is `federal` or `maryland`. |
| `source/pages/TaxpayerDashboard.tsx` | Text about the federal and Maryland return. |
| `source/pages/EitcInteractiveAtlas.tsx`, `server/vita/tools/eitc.ts` | Shows federal, Maryland and one Pennsylvania percentage. |
| `server/vita/pa40/` | Pennsylvania PA-40 generator and XML exist but no route, table or page uses them. |
| `server/vita/rules/citations.ts` | Citations for federal, Maryland and Pennsylvania (all unapproved). |
| Estimate tests and sample data | Use `baltimore_city` and Maryland as the sample. |

## What is missing for a more complete VITA app, in priority order (for the owner to choose from)

1. Pennsylvania in the flow: a PA-40 return record, calculation, routes and screens. The generator exists, nothing calls it.
2. A calculation that does not depend on Maryland: federal estimate without a county, state chosen by the taxpayer.
3. Wire the Form 8879 ceremony into routes and the e-file gate (open item 2).
4. Seasonal deletion, separate case-scoped benefits consent, practice returns and a dev-only sign-in (stage 7).
5. Quality review gates from Pub 5838 chapter 5: Tax Table lookup, whole-dollar rounding, no self-review, 24-hour reject notice (stage 6).
6. Staff screen for returning-client lookup.
7. Accessibility checks with a person: contrast and a screen reader.
8. Approved answers: only 4 exist.
9. Verify the CTC parameter against the IRS page, and model the 3-or-more-children worksheet.

## Things to know

- Tests that start PostgreSQL need a non-root user. The sandbox runs as root.
- Do not run large `grep` over test logs: failing-route tests print long error logs on purpose.
- The Dependabot PRs for TypeScript 7, `@simplewebauthn` 14, Vite 8 with plugin-react 6 and React types are closed on purpose. Each needs its own planned migration PR.
- Open items for the owner are in `docs/2026-12-25-open-items.md`, `docs/2026-12-25-ci.md` and `docs/2026-12-25-dependabot-review.md`.
- Stop and report after stage 5, before stage 6 (Pub 5838 chapter 5 gates).
