# Open items for the owner (2026-12-25)

Items that need a person with the official text or an owner decision. Nothing below is guessed in code.

## 1. Statutory citations to check against the official code

Every citation in `app/server/vita/rules/citations.ts` carries `approvalStatus: unapproved_reference_candidate`. The sources disagree in these places. Do not pick a winner without the official code.

| Topic | Source A | Source B |
| --- | --- | --- |
| PA flat tax rate | `formPA40Generator` header: 72 P.S. § 7307 | IEE citation corpus: 72 P.S. § 7302 |
| PA Tax Forgiveness (Schedule SP) | `formPA40Generator` header: 72 P.S. § 7307.7 | IEE citation corpus: 72 P.S. § 7314 |
| MD earned income credit | IEE corpus: MD Tax-General § 10-701 | not independently confirmed |
| MD child tax credit | IEE corpus: MD Tax-General § 10-751 | not independently confirmed |

The registry currently uses Source B (the corpus) for Pennsylvania and the corpus for Maryland. The PA-40 generator's own header comment still cites Source A. Until the owner confirms, a displayed citation must show its approval status.

## 2. Form 8879 ceremony storage (decided)

The owner chose a dedicated table pair, not `ero_attestations`. Migration `0008_form8879_ceremony.sql` adds `form8879_signature_requests` and `form8879_ceremonies`. `ero_attestations` is unchanged. Remaining work:

- Route handlers that call the ceremony are not written. The adapters and the service are tested, but no HTTP route uses them yet.
- `VITA_PIN_KEY_ID` and `VITA_PIN_KEY` must be provisioned per deployment (README, "ERO PIN key").
- `retain_until` defaults to December 31 of the year after creation. Stage 7 replaces it with each site's real season end and calls `purgeExpiredCeremonies`.
- The MeF queue does not yet read the ceremony tables. This repository's queue checks `signature_records` and `ero_attestations`. Wiring the ceremony in as the transmission gate changes the filing flow, so it is left for a decision.

## 3. IRS schema bundle

The 2 skipped tests run only with a local copy of the IRS TY2025 schemas (README, "IRS schema tests"). An optional CI job that downloads them is planned for stage 5 and will not block merges.

## 4. Refundable child tax credit earned-income limit

`server/tax/authority/programs/maryland/income-tax/current/tax-rules-engine.ts` limits the refundable child tax credit by the per-child cap only. IRC 24(d) also limits it to a percentage of earned income over a threshold. The percentage and threshold are not in `@workspace/policy-parameters`. Decision: add them as a parameter with the IRS source, then apply them in the engine. Until then the estimate page warns when a refundable part is shown, and the engine can overstate the credit at low wages for any caller.

## 5. Approved answers

`shared/helpQuestions.ts` holds 4 approved answers. The question page and counselor search return only those. Someone who can approve answers needs to supply more.

## 6. Unconfirmed assumptions

Target tax year TY2025, jurisdictions federal plus Maryland plus Pennsylvania, written training tracks in place of videos.
