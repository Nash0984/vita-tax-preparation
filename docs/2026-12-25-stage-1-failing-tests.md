# Stage 1: fix the 4 failing audit tests (2026-12-25)

Assumptions the owner has not confirmed: target tax year TY2025, jurisdictions federal plus Maryland plus Pennsylvania, written training tracks in place of videos.

## Result

| Check | Before | After |
| --- | --- | --- |
| `pnpm run typecheck` | pass | pass (exit 0) |
| `pnpm run build` | pass | pass (exit 0) |
| `pnpm run test`, app vitest | 489 pass, 4 fail, 2 skipped, 47 files | 495 pass, 0 fail, 2 skipped, 48 files |
| `pnpm run test` exit code | 1 | 0 |

## Cause 1: the 4 failures

`tests/e2e/auditReconstruction.test.ts` called `mefTransmissionService.transmit(returnId, xml, tenant)`. The service now takes `transmit(reservation, xml)`. A string passed as the reservation has no `attemptId` or `submissionId`, so the compare-and-set update matched no row and threw "The transmission was already reconciled".

## Fix 1

The test now sends the way the e-file queue does:

1. Claim the return (`efileStatus` = `queued`).
2. `reserve(row, signedXml)`. This needs `jawn_vita_efile_diy_mef_efin` (set to `123456` in `beforeEach`) and signed XML whose `OriginatorGrp/EFIN` matches.
3. `transmit(reservation, signedXml)`.

The stubbed bridge now echoes the `X-MeF-Submission-ID` header into a full acknowledgement (namespace `http://www.irs.gov/efile`, `EFIN`, `ExtndGovernmentCd`, `SubmissionTyp`). The old fixture lacked those fields, so the strict parser would have rejected it. The test also asserts the first send is `transient_error`, the retry is `rejected` with `R0000-902`, and the retry is attempt 2. No test was skipped or disabled.

## Cause 2: a test file that never ran

`tests/frontend/post-filing.dom.test.ts` declares `@vitest-environment jsdom`. `jsdom` was not a dependency, so vitest failed to start that worker and exited 1 with an unhandled error. The README count of 47 files excluded it.

## Fix 2

`jsdom@^26` added to `app` devDependencies. The file now runs and passes (48 files).

## Open items

- 2 tests stay skipped. Both use `it.runIf` in `tests/integration/form1040-mef-amounts.test.ts` and run only when the IRS schema directory is present (`officialRoot`, `fullReturnSchema`). No schema files are in this repository. Decision for the owner: supply the IRS schema bundle (public, not practice data) or keep the 2 as conditional.
- Postgres tests need a non-root user with `initdb` and `pg_ctl` on the path.
