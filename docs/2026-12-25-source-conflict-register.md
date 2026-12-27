# Source-conflict register (2026-12-25, resolved 2026-12-27)

Four citation conflicts for Pennsylvania and Maryland were opened on 2026-12-25 and **resolved on 2026-12-27** against the official statutory texts from the Pennsylvania General Assembly (`palegis.us`, Act 2 of 1971 PDFs) and the Maryland General Assembly (`mgaleg.maryland.gov`, Tax-General Article).

Note: `CITATION_APPROVAL_STATUS` in `app/server/vita/rules/citations.ts` remains `unapproved_reference_candidate` globally until the remaining federal/regulatory entries in the registry are individually reviewed and approved by the owner.

Source labels: **Generator** is the header comment in `app/server/vita/pa40/formPA40Generator.ts`, `formPA40XmlGenerator.ts`, and `app/integrations/state/schema/xsd/pa-efile-pa40.xsd`. **Corpus** is `app/server/tax/authority/citations/vita-statutory-sources.ts` and `app/server/vita/rules/citations.ts`.

Machine-readable copy: `app/server/vita/rules/sourceConflicts.ts` (`SOURCE_CONFLICTS = []`, `RESOLVED_SOURCE_CONFLICTS = [C1..C4]`). `app/tests/vita/sourceConflicts.test.ts` fails if any rejected citation returns or any aligned file drops the verified citation.

## C1. Pennsylvania personal income tax rate

| Field | Entry |
| --- | --- |
| Previous sources | Generator: `72 P.S. § 7307` (incorrect — Part IV-A S corporations). Corpus: `72 P.S. § 7302`. |
| Resolution | **`72 P.S. § 7302`** — Act 2 of 1971, Section 302, "Imposition of Tax" imposes the 3.07% flat personal income tax rate ("three and seven hundredths per cent"). |
| Official source | `https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=002.&subsctn=000.` (SHA-256 `55e0562c56e8a6fc...`, read 2026-12-27). |
| Status | Resolved against official code (2026-12-27). |
| Files aligned | `formPA40Generator.ts`, `pa-efile-pa40.xsd`, `citations.ts` (`pa-23`), `vita-statutory-sources.ts`. |

## C2. Pennsylvania Tax Forgiveness (Schedule SP)

| Field | Entry |
| --- | --- |
| Previous sources | Generator: `72 P.S. § 7307.7` (incorrect — Part IV-A S corporations). Corpus: `72 P.S. § 7314` (incorrect — credit for income taxes imposed by other states). |
| Resolution | **`72 P.S. § 7304`** — Act 2 of 1971, Section 304, "Special Tax Provisions for Poverty" establishes PA Tax Forgiveness ($6,500 single / $13,000 married / $9,500 per dependent). |
| Official source | `https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=004.&subsctn=000.` (SHA-256 `6320b87a0e2b5779...`, read 2026-12-27). |
| Status | Resolved against official code (2026-12-27). |
| Files aligned | `formPA40Generator.ts` (header + line 522), `formPA40XmlGenerator.ts`, `pa-efile-pa40.xsd`, `citations.ts` (`pa-24`), `vita-statutory-sources.ts`, `citations.test.ts`. |

## C3. Maryland earned income credit

| Field | Entry |
| --- | --- |
| Previous sources | Corpus only: `MD Tax-General § 10-701` (incorrect — credit for income tax withheld and estimated tax payments). |
| Resolution | **`MD Tax-General § 10-704`** — Maryland Earned Income Tax Credit (50% nonrefundable / 45% refundable / 100% childless provisions). |
| Official source | `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-704` (read 2026-12-27). |
| Status | Resolved against official code (2026-12-27). |
| Files aligned | `citations.ts` (`md-18`), `vita-statutory-sources.ts`, `citations.test.ts`. |

## C4. Maryland child tax credit

| Field | Entry |
| --- | --- |
| Previous sources | Corpus only: `MD Tax-General § 10-751`. |
| Resolution | **`MD Tax-General § 10-751`** confirmed — $500 refundable credit per qualified child (under age 6, or under age 17 with a disability) with federal AGI below $15,000, phased down by $50 per $1,000 or fraction thereof. |
| Official source | `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-751` (read 2026-12-27). |
| Status | Resolved against official code (2026-12-27). |
| Files aligned | `citations.ts` (`md-19`), `vita-statutory-sources.ts`. |

## Other section numbers checked alongside C1–C4

- `72 P.S. § 7303` (Act 2 of 1971, Section 303): confirmed "Classes of Income" (kept in `formPA40Generator.ts`, `formPA40XmlGenerator.ts`, `pa-efile-pa40.xsd`).
- `72 P.S. § 7308`: is nonresident individuals' taxable income, **not** the Educational Improvement Tax Credit. Updated `formPA40Generator.ts` header to `72 P.S. § 8701-F` and removed `72 P.S. § 7308 — Pennsylvania EITC` from `pa-efile-pa40.xsd`.
