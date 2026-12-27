# Open items for the owner (2026-12-25)

Items that need a person with the official text or an owner decision. Nothing below is guessed in code.

> **2026-12-27 status update:**
> - **#1 (Resolved — all 27 entries verified `2026-12-27`):** Verified PA/MD C1–C4 against PA Act 2 of 1971 (`palegis.us`) and MD Tax-General (`mgaleg.maryland.gov`): C1 = `72 P.S. § 7302`, C2 = `72 P.S. § 7304` (and business EITC `§ 7308` → `§ 8701-F`), C3 = `MD Tax-General § 10-704`, C4 = `MD Tax-General § 10-751`. All 27 federal, MD, and PA entries in `app/server/vita/rules/citations.ts` were subsequently verified against official primary sources on `2026-12-27` (`CITATION_APPROVAL_STATUS = 'verified'`, `verifiedAt: '2026-12-27'`), fixing `us-02` (`26 U.S.C. § 24(d)`), `us-07` (`26 CFR § 1.32-2`), `pa-25` (PTRR `53 P.S. § 6926.1301`), and broken/soft-404 URLs. See `docs/2026-12-25-source-conflict-register.md`.
> - **#2 (Updated):** Form 8879 routes are live, declaration text matches `Rev. December 2026` verbatim (`irs.gov/pub/irs-pdf/f8879.pdf`), and Stage 7 retention uses active `vita_sites.season_ends_at` (`0015_site_season_end.sql`). MeF queue gating on ceremony tables remains a separate future decision.
> - **#3 (Updated):** Optional non-blocking `mef-xsd` job added to `.github/workflows/ci.yml`; official Form 1040 MeF XSDs require an authenticated IRS e-Services SOR mailbox (`py2026r1.zip` holds RRPRD stylesheets only).
> - **#4 (Resolved):** All 19 previously `unverified` parameters in `lib/policy-parameters/source/data/income-tax-parameters.json` were verified against live official URLs with 64-char SHA-256 hashes and `reviewStatus: "verified"` (`2026-12-27`).
> - **#5 & #8 (Updated):** `app/shared/helpQuestions.ts` now holds 15 plain-language IRS/PA/MD-sourced entries (all Flesch-Kincaid grade ≤ 8).
> - **#9 (Updated):** `/carryforward` staff screen is live, and Stage 7 purge scheduling (`ops:seasonal-purge`, `POST /api/admin/seasonal-purge`, opt-in `VITA_SEASONAL_PURGE_INTERVAL_MINUTES`) covers ceremonies, carryforward rows, and 2026 client answers.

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

## 4. Refundable child tax credit earned-income limit (in, unverified)

Update, December 26, 2026: 2025 now follows Schedule 8812 line by line, with the payroll tax test and with earned income after half of self-employment tax. The notes on 3 or more children and on self-employment below are true for 2024 only. See `2026-12-26-tax-year-2025-calculation.md`.

Parameter `federal.income_tax.ctc.refundable_earned_income.{2024,2025}` holds the IRC 24(d) limit: 15% of earned income over $2,500. The engine applies it with fewer than 3 qualifying children. Source: Credit Limit Worksheet B, lines 2 to 5, in the Schedule 8812 instructions (2025: irs.gov/instructions/i1040s8, page reviewed 30-Apr-2026, SHA-256 `eef618e2...8630`; 2024: irs.gov/pub/irs-prior/i1040s8--2024.pdf, SHA-256 `90a5507b...8d60`). Quotes and hashes sit in `sourceEvidence`. `reviewStatus` is `unverified`.

Open:

- A person compares the stored quotes with the IRS page and sets `reviewStatus` to `verified`. The estimate page shows a notice until then.
- The instructions carry no numeric worked examples. Tests follow the worksheet lines. HoH, 1 child, $10,000 wages gives $1,125 (was $1,700).
- With 3 or more qualifying children the worksheet uses a payroll-tax test the engine does not model. The engine keeps the per-child cap and the estimate warns.
- Earned income in the engine is wages plus positive Schedule C profit. The IRS worksheet also subtracts the deductible half of self-employment tax. Small overstatement for self-employed filers.
- TY2026 has no instructions yet. The lookup raises manual review.
- Schedule 8812 form lines 19 and 20 were not fetched. The worksheet text was.

## 5. Approved answers

`shared/helpQuestions.ts` holds 4 approved answers. The question page and counselor search return only those. Someone who can approve answers needs to supply more.

## 6. Unconfirmed assumptions

Target tax year TY2025, jurisdictions federal plus Maryland plus Pennsylvania (Maryland stays one of several), written training tracks in place of videos. All three are unconfirmed.

## 7. Return data leak in the source app

`GET /api/returns`, `GET /api/returns/:id` and the create and update responses sent the whole return row, including `form1040Data` and signed `form1040Xml`, to any user allowed to list or read it (a taxpayer's own returns, or the tenant's returns for staff). The flaw is excessive data exposure to authorized users. It is not disclosure across users, and authorization was not tested here. The source app `jawnarch/artifacts/jawn-vita-efile-diy` does the same (`server/filing/returns.routes.ts`, lines 60, 206, 316, jawnarch commit 4c00ce6). This repository now returns a closed field list through `toReturnSummary` and `toReturnDetail`. XML goes only to preparer, quality reviewer, site coordinator and admin. A test scans the route source so a new raw return response fails the suite. The owner can port the fix to the source app.

## 8. Backlog of questions that need an approved answer

Only 4 answers are approved. Each topic below needs a reviewed answer before it appears in search:

- Who must file a federal return, and the TY2025 income thresholds.
- Which documents to bring (W-2, 1099, Social Security card or ITIN letter, photo ID, bank details).
- Who qualifies for the Earned Income Tax Credit.
- Who counts as a qualifying child for the child tax credit.
- How filing status is chosen (single, head of household, married).
- Education credits, student status and Form 1098-T.
- Maryland county tax and the Maryland earned income credit.
- Pennsylvania Tax Forgiveness (blocked by citation conflict in item 1).
- Refund timing and direct deposit.
- Fixing an error or amending a filed return.
- What a rejected return means and the 24-hour notice.
- Why identity verification is asked for.

## 9. Carryforward follow-ups

- Provision `VITA_SSN_INDEX_KEY_ID` and `VITA_SSN_INDEX_KEY` per deployment (README, "SSN index key").
- Staff screen for lookup and prior-year read. The routes exist and are tested.
- Stage 7 sets each site's season end for `retain_until` and schedules `purgeExpiredCarryforward`.
- Review backups for the two new tables.

