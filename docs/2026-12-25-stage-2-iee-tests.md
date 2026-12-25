# Stage 2: tests for IEE form generators and e-file code (2026-12-25)

Assumptions the owner has not confirmed: target tax year TY2025, jurisdictions federal plus Maryland plus Pennsylvania, written training tracks in place of videos.

## Result

| Check | Before (main) | After |
| --- | --- | --- |
| `pnpm run typecheck` | exit 0 | exit 0 |
| `pnpm run build` | exit 0 | exit 0 |
| `pnpm run test` | exit 0 | exit 0 |
| app vitest | 495 pass, 2 skipped, 48 files | 632 pass, 2 skipped, 54 files |

137 new tests. Source: `jawnarch` commit 4c00ce6, `artifacts/jawn-iee/source/programs/vita`.

## What is staged

The IEE files under test are copied unchanged, except for import paths, into `app/server/iee/vita/`. Nothing imports them yet. Stage 3 ports them behind injected interfaces and the tests move with them.

| File | Tests |
| --- | --- |
| `formPA40Generator.service.ts` | PA-40 tax, Schedule SP tiers, WPTC, Philadelphia wage tax, PDF output |
| `formPA40XmlGenerator.service.ts` | envelope, field mapping, validation, XSD validation with `xmllint-wasm` |
| `modernizedEFileResiliency.state.ts` | backoff table, degraded and offline thresholds, recovery |
| `privacy/vitaSsnHash.ts` | normalization, tenant scope, null on bad input, constant-time compare |
| `form8879.returnSnapshot.ts` | the IEE `node:test` file, converted to vitest |

Also new: `tests/services/mefSubmissionAck.test.ts` covers this repository's own `mefSubmissionId` and `parseMefAcknowledgement` (30 tests), since stage 3 builds on them.

New dependencies: `jspdf@^4.2.1`, `xmllint-wasm@^5.3.0`. New file: `app/integrations/state/schema/xsd/pa-efile-pa40.xsd`.

## Not covered, and why

- `form1040*` and `form502*` generators: `app/server/tax` already has them with tests in `tests/integration`. Stage 3 compares the IEE versions against these.
- `eFileQueue.service.ts` (2,621 lines), `modernizedEFileTransmission.service.ts`, `modernizedEFileSessionPool.service.ts`: they call the IEE database, audit log and session pool directly. This repository has its own queue and transmission service with tests. Stage 3 ports the pieces named in the plan only.
- `form8879.service.ts`: depends on the database, signature and encryption services. Stage 3 puts them behind interfaces, then adds tests against fakes.
- `vitaTaxRulesEngine.service.ts` (1,809 lines): tests are written in stage 3 with the port, because the citation structure is the thing to preserve.

## Findings for stage 3

1. PA-40 submission ID timestamp is malformed. The code does `toISOString().replace(/[-:]/g, '').slice(0, 14)`, which keeps the `T` and cuts the seconds to one digit: `PA40-20261225T16515-XXXXXXXXXX`. The intended format is 14 digits. The test pins the current format and says so. The fix flips the pattern.
2. The PA-40 PDF prints the full SSN. A paper PA-40 requires it, so the test pins it. Decision for the owner: mask the SSN on the preview PDF.
3. `vitaSsnHash.ts` imports a tenant-keyed HMAC from the IEE encryption service. This repository has none. `privacy/piiBlindIndex.ts` is a stub that throws, and the tests mock it. Stage 3 replaces it with an injected interface.
4. The PA XSD validates only the envelope. The `FormPA40` body is `xs:any` with `processContents="skip"`, so field-level errors pass XSD validation.
5. `validateXML` resolves the XSD from `process.cwd()`. It fails when the process starts outside `app/`.
6. Fail-closed paths that tests now cover: missing resident credit, missing Schedule SP inputs, missing or inconsistent Philadelphia wage split, unpublished tax year. Each raises `ManualReviewRequiredError`.
