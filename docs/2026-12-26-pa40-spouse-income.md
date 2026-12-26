# PA-40: spouses kept separate on a joint return

## Source, excerpts read 2026-12-26 (search excerpts of the PDFs; the full instructions were not read)

2025 Pennsylvania Personal Income Tax Return Instructions (PA-40 IN), "Joint Income - Joint Returns":
https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforindividuals/pit/documents/2025/2025_pa-40in.pdf

> The income and losses of a taxpayer and spouse must be determined separately.

> PA law does not allow spouses to offset income and losses with each other, even when both have activity in the same income class. You must follow these rules: 1. If each realizes a net profit, gain, or income, add the net income amounts together and report that total on the appropriate line. 2. If each realizes a net loss, add the net losses and report that total on the appropriate line. [...] 3. If one spouse has a net profit, income or gain and the other spouse has a net loss, report only the net income on the appropriate line. Do not take into account the spouse's loss.

> All joint income and losses must be split equally when calculating net income (loss) for the taxpayer and spouse.

Also read: PA Schedules A and B (separate schedules for taxpayer and spouse unless all income is joint), PA Schedule T (spouses may not use each other's costs against winnings), and https://pa.gov/agencies/revenue/forms-and-publications/pa-personal-income-tax-guide/tax-forgiveness ("Each spouse's tax forgiveness, if any, must be determined separately").

## What was built

- `combineSpouseClass(taxpayer, spouse)` (`app/server/vita/pa40/jointIncome.ts`): both positive add, both negative add, income against a loss reports the income only.
- The PA estimate and the stored PA-40 record take an optional `spouse` block with the spouse's net business profit, net gain from property and rents and royalties (the three lines that allow a loss: 4, 5 and 6). The fields above it are then the taxpayer's own amounts. The result carries `jointIncome` (taxpayer, spouse, reported per class), and the page shows it in a "Joint income, by spouse" table.
- Compensation, interest, dividends, estate and trust, and gambling winnings have no loss to offset, so they stay as single amounts. The page does not split them by spouse.

## Left unknown, on purpose

- One spouse with a loss and the other with exactly zero: the text does not say. The code reports the loss on its own, since nothing is offset.
- Tax forgiveness "determined separately" for each spouse: the pages read say it, but the rule for splitting the tax and the claim between spouses was not read in full. Not built. The form still takes one Schedule SP eligibility income.
- Splitting jointly owned property equally: stated, not built. The preparer enters each spouse's share.
- Per-spouse income on the PA-40 XML and the Schedule A, B, T pages: not built.

Tests: `paJointIncome.test.ts` (the three rules as rows, and through the estimate), `paForm.test.ts`, `paEstimate.dom.test.ts`.
