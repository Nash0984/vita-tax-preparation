# What 2026 returns need

Bottom line: the IRS has published the final 2026 Form 1040, most of its schedules, the 2026 tax tables and the 2026 inflation amounts. Schedule 3-A is still a draft, and the final Form 1040 tells filers to attach it. A 2026 return that claims the earned income credit, the additional child tax credit, the refundable American opportunity credit or the refundable adoption credit cannot be finished until the final Schedule 3-A is out.

Read on 2026-12-26 and again on 2027-01-01. Each PDF on irs.gov is replaced in place, so read it again before coding a line number.

## Published and final

| Item | Status read | Source |
| --- | --- | --- |
| Form 1040 (2026) | Final, created 11/17/26 | https://www.irs.gov/pub/irs-pdf/f1040.pdf |
| Schedules 1, 1-A, 2, 3 and EIC (2026) | Final | https://www.irs.gov/pub/irs-pdf/f1040s2.pdf (and `f1040s1`, `f1040s1a`, `f1040s3`, `f1040sei`) |
| Schedule 8812 (2026) | Final, created 8/18/26 | https://www.irs.gov/pub/irs-pdf/f1040s8.pdf |
| Forms 8863 and 8839 (2026) | Final | https://www.irs.gov/pub/irs-pdf/f8863.pdf, https://www.irs.gov/pub/irs-pdf/f8839.pdf |
| Form 8879 (Rev. December 2026) | Final. The declaration text changed | https://www.irs.gov/pub/irs-pdf/f8879.pdf |
| Tax table and EIC table (2026) | Final, Aug 28, 2026 | https://www.irs.gov/pub/irs-pdf/i1040tt.pdf |
| 2026 amounts | Final, Rev. Proc. 2025-32, section 4 | https://www.irs.gov/pub/irs-drop/rp-25-32.pdf |
| Publication 596 (2026) | Final | https://www.irs.gov/pub/irs-pdf/p596.pdf |
| Publications 4012 and 4491 (Rev. 10-2026) | Final, for 2026 returns | https://www.irs.gov/pub/irs-pdf/p4012.pdf, https://www.irs.gov/pub/irs-pdf/p4491.pdf |
| Form 13614-C (Rev. 10-2026) | Final, asks about 2026 | https://www.irs.gov/pub/irs-pdf/f13614c.pdf |
| Schedule 8812 instructions (2026) | Final, Dec 23, 2026, Cat. No. 59790P. Read 2027-01-01 | https://www.irs.gov/pub/irs-pdf/i1040s8.pdf |
| Final rule on the refunded part of four credits | T.D. 10064, 91 FR 85190, published 2026-12-23, effective 2027-02-22, applies to tax years ending on or after 2026-12-23 | https://www.govinfo.gov/content/pkg/FR-2026-12-23/html/2026-26208.htm |

## Not published yet

| Item | Status read | Where to look |
| --- | --- | --- |
| Schedule 3-A (2026) | Draft, created 6/24/26, marked "DRAFT - DO NOT FILE". Still the draft on 2027-01-01 | https://www.irs.gov/pub/irs-dft/f1040s3a--dft.pdf |
| Form 1040 instructions (2026), which hold the Schedule 3-A instructions | Draft of Nov 24, 2026. Still the draft on 2027-01-01 | https://www.irs.gov/pub/irs-dft/i1040gi--dft.pdf |
| Publication 501 (2026), the filing requirement chart | The final file is still 2025 on 2027-01-01 | https://www.irs.gov/pub/irs-pdf/p501.pdf |
| E-file schema and business rules (2026) | Version 5.0 (Nov 5) and 5.1 (Dec 29, 2026) have a production date of "TBD". The IRS has not announced the day it opens e-file for 2026 returns (news releases read 2027-01-01). The packages come only through an IRS e-Services account | https://www.irs.gov/tax-professionals/tax-year-2026-modernized-e-file-schema-and-business-rules-for-individual-tax-returns-and-extensions |
| 2026 PA-40 and its instructions | Not found on pa.gov on 2027-01-01. The 2026 estimated tax instructions are out and use 3.07 percent | https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforindividuals/pit/documents/2026/2026_rev-413i.pdf |
| 2026 Maryland resident booklet | Not found on 2027-01-01. A Comptroller alert gives the rate changes and two 2026 county rates | https://www.marylandcomptroller.gov/content/dam/mdcomp/tax/legal-publications/alerts/tax-alert-changes-to-standard-and-itemized-deductions-and-to-state-and-local-income-tax-rates-from-the-2025-legislative-session.pdf |

## What changed on the 2026 Form 1040

- Page 1 asks each filer: "At the time you file your return, are you, and your spouse if filing jointly, a U.S. citizen, U.S. national, or an alien lawfully authorized to work in the U.S.?" This is a different test from the "qualified alien" test on Schedule 3-A. Keep the two answers apart in the data.
- Line 12f is new: a charitable deduction for people who do not itemize.
- Lines 13a and 13b traded places. 13a is Schedule 1-A, line 44. 13b is the business income deduction.
- Line 24 is now 24a, 24b and 24c. 24b comes from Form 1062.
- Line 32 is now 32a, 32b and 32c. 32b is the amount from Schedule 3-A. 32c is 32a minus 32b, and line 33 uses 32c.
- Schedule 2 is regrouped. Its line 20 feeds Schedule 3-A, line 4.

## What Schedule 3-A does (draft of 6/24/26)

1. Lines 1a to 2: Form 1040 line 32a minus line 31. That leaves the four credits.
2. Lines 3 to 5: Form 1040 line 24a minus Schedule 2 line 20.
3. Line 6: line 2 minus line 5, if more than zero. This is the refunded part. If it is zero, stop. No status answer is needed.
4. Line 7: does the filer want to receive it? "No" sends the line 6 amount to Form 1040 line 32b.
5. Line 8: "Are you or your spouse a U.S. citizen, U.S. national, or qualified alien?" "Yes" puts zero on line 32b. "No" puts the line 6 amount there.

Rules from T.D. 10064 that the code needs:

- One spouse with the status is enough on a joint return (26 CFR 1.32-4(b)(4)).
- The status that counts is the one on the day the filer files the first return that claims the credit for that year. A later amended return does not change it for that credit (1.32-4(e) and examples 4 and 5).
- The credits still reduce tax for a filer without the status. Withholding is still refunded (1.32-4(f), example 8).
- The filer makes the declaration under penalty of perjury. The rule does not ask a preparer to check immigration papers.
- The rule's examples have worked numbers for each credit. Use them as test cases: 1.32-4(f) examples 6 to 8, 1.24-3(f) examples 6 to 8, 1.23-2(f) examples 6 to 8.

Publications 4012 and 4491 describe Schedule 3-A with three parts. The draft form has two. Follow the form.

Two lawsuits ask a court to stop the rule. Their dated status is in `app/shared/refundedCreditRule.ts`. A court order could change or remove Schedule 3-A, so keep it in its own module.

## What was built

`docs/2026-12-26-tax-year-2026-returns.md` says what the app now does for 2026. The two tables below show the state before that work.

## What this repository had and lacked for 2026

Has, in `lib/policy-parameters/source/data/income-tax-parameters.json`: 2026 brackets, standard deduction, earned income credit, child tax credit and education credit phaseout. The brackets, standard deduction, earned income credit and child tax credit match Rev. Proc. 2025-32.

Lacks:

| Need | Where 2025 is handled now | Source for 2026 |
| --- | --- | --- |
| 2026 tax table | `app/server/tax/authority/programs/federal/income-tax/ty2025-tax-table.json` and `federalTaxTable.ts` | Publication 1040 (2026) |
| Refundable child tax credit earnings limit | Record exists for 2024 and 2025 | Schedule 8812 (2026), lines 18a to 20: 15 percent of earnings over $2,500 |
| Earned income credit investment limit | Same | $12,200, Rev. Proc. 2025-32, section 4.06(2) |
| American opportunity credit, dependent care credit, alternative minimum tax records | Same | Form 8863 (2026), Form 2441 (2026, not read), Rev. Proc. 2025-32, section 4.10 |
| Filing requirement amounts | `taxYearParameters`, 2025 only | Waits for Publication 501 (2026) |
| Work-valid Social Security number for the education credits | Not checked | Form 8863 (2026), "Before you begin" |
| Schedule 1-A deductions and line 12f | Not found in the engine | Schedule 1-A (2026) and the final 1040 instructions |
| Schedule 3-A, page 1 status question, lines 32a to 32c | Not built | Final Schedule 3-A |
| Form 8879 text | Updated verbatim on 2026-12-27 to Form 8879 (Rev. December 2026) in `app/server/vita/ceremony/form8879.ts` | Form 8879 (Rev. December 2026), SHA-256 `37eef83a...af58` |
| E-file XML | `form1040XmlGenerator.ts` special-cases 2025 and refuses a year with no known production schema | IRS schema package, after a production date is set |
| Pennsylvania and Maryland 2026 | 2025 records only | The 2026 booklets |
| Tax year choices on screens | `VitaCalculator.tsx`, `PaEstimate.tsx`, `paForm.ts`, practice households | None needed |

## Suggested order

1. 2026 amounts and tax table, with tests from the IRS tables.
2. 2026 as a tax year on the estimate page, marked as an estimate.
3. Schedule 3-A arithmetic (lines 1a to 6) behind a clear "draft form" label, tested with the rule's own examples.
4. The status question, line 7 and line 8, only after the final Schedule 3-A and its instructions are posted.
5. E-file XML last. IRS sending stays off.
