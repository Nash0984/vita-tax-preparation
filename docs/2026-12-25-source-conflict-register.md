# Source-conflict register (2026-12-25)

Four citation conflicts for Pennsylvania and Maryland. Every entry is **unapproved**. No person has compared any reading with the official code. The app takes the reading in the "App takes" row only because the registry has to show some citation, and it labels each one `unapproved_reference_candidate`.

Origin: `docs/2026-12-25-open-items.md`, item 1. Nothing here changes a value. The tax amounts (3.07% flat rate, Schedule SP tiers, 10% Working Pennsylvanians credit) come from parameters and tests that cite the PA-40 instructions, not from either section number.

Source labels: **Generator** is the header comment in `app/server/vita/pa40/formPA40Generator.ts` and `formPA40XmlGenerator.ts`. **Corpus** is the IEE citation corpus, ported as `app/server/tax/authority/citations/vita-statutory-sources.ts` and `app/server/vita/rules/citations.ts`.

Machine-readable copy: `app/server/vita/rules/sourceConflicts.ts`. `app/tests/vita/sourceConflicts.test.ts` fails when a listed citation disappears from its file, when the registry stops showing the reading the app takes, or when this document stops listing a citation.

## C1. Pennsylvania flat income tax rate

| Field | Entry |
| --- | --- |
| Sources | Generator: 72 P.S. § 7307. Corpus: 72 P.S. § 7302 (`vita-statutory-sources.ts` line 333, `citations.ts` id `pa-23`). |
| Readings | A: the rate is imposed by § 7307. B: the rate is imposed by § 7302. |
| App takes | B, § 7302. Rate value 0.0307 comes from parameter `pa.income_tax.flat_rate`, cited to the 2025 PA-40 instructions. |
| Tests that pin it | `app/tests/vita/citations.test.ts`: "adds Pennsylvania authority for income tax" (expects § 7302); "marks every citation as an unapproved reference candidate". `app/tests/vita/formPA40.test.ts`: "applies the 3.07% flat rate" (value only). |
| Status | Unapproved. |
| Needs | A person reads 72 P.S. § 7302 and § 7307 in the official code and records which one imposes the rate. |

## C2. Pennsylvania Tax Forgiveness (Schedule SP)

| Field | Entry |
| --- | --- |
| Sources | Generator: 72 P.S. § 7307.7. Corpus: 72 P.S. § 7314 (`vita-statutory-sources.ts` line 345, `citations.ts` id `pa-24`). |
| Readings | A: forgiveness sits in § 7307.7. B: it sits in § 7314. |
| App takes | B, § 7314, plus "PA-40 Instructions". Tier amounts come from parameter `pa.tax_forgiveness.schedule_sp.2025`. |
| Tests that pin it | `citations.test.ts`: "cites Pennsylvania tax forgiveness only with Pennsylvania authority" (expects § 7314 then PA-40 Instructions). `formPA40.test.ts`: "Schedule SP tax forgiveness (TY2025 tiers)", 6 cases (values only). |
| Status | Unapproved. |
| Needs | A person reads both sections and records which one holds forgiveness. |

## C3. Maryland earned income credit

| Field | Entry |
| --- | --- |
| Sources | Corpus only: MD Tax-General § 10-701 (`vita-statutory-sources.ts` line 270, `citations.ts` id `md-18`). No second source. |
| Readings | A: § 10-701 is the Maryland EIC section. No competing reading exists in the repository. |
| App takes | A. The 50% refundable rate is a parameter, not read from the citation text. |
| Tests that pin it | `citations.test.ts`: "puts federal authority before state authority" (last MD citation is § 10-701). |
| Status | Unapproved, not independently confirmed. |
| Needs | A person opens the official Maryland Tax-General code and confirms the section number and title. |

## C4. Maryland child tax credit

| Field | Entry |
| --- | --- |
| Sources | Corpus only: MD Tax-General § 10-751 (`vita-statutory-sources.ts` line 283, `citations.ts` id `md-19`). |
| Readings | A: § 10-751 is the Maryland child tax credit section. No competing reading. |
| App takes | A. |
| Tests that pin it | `citations.test.ts` "marks every citation as an unapproved reference candidate" (status only). No test pins the section number. |
| Status | Unapproved, not independently confirmed. |
| Needs | Same check as C3. |

## Other section numbers in the Generator header, not yet in conflict

`formPA40Generator.ts` also cites 72 P.S. § 7303 (taxable income classes) and § 7308 (educational improvement tax credit). The corpus has no entry for either, so there is no conflict to register. A person should check both when C1 and C2 are checked.

## Rule for changing a reading

Change a section number only with the official text in hand. Update the code, `citations.test.ts` and this register in one PR, and keep `approvalStatus` at `unapproved_reference_candidate` until the owner approves it.
