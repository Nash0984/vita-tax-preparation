# PA-40: spouses kept separate on a joint return

## Source, read 2026-12-26

The parent session read the full 2025 PA-40 instructions PDF (sha256 `e8996504a4302a65055e697ba6301a3e41a411a4802645a5fc5f653f7538c172`) and confirmed the three rules below are in it word for word. This session first saw them as search excerpts and has not read the whole PDF itself.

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

## The instructions' worked example (in a test)

Mary has 5,000 and Ben has 35,000 of business income. A joint store loses 8,000, split equally (4,000 each), so Mary has 1,000 and Ben has 31,000. Line 4 reports 32,000. `paJointIncome.test.ts` checks that, directly and through the estimate.

## Tax forgiveness

The full PDF says married claimants, filing jointly or separately, determine one total joint Eligibility Income. So the single Schedule SP eligibility income the form already takes is right, and this is settled (per the parent session's reading of the PDF). It is the same on the PA tax forgiveness page: "the eligibility income of both the claimant and the claimant's spouse are considered".

## Left unknown, on purpose

- One spouse with a loss and the other with exactly zero: the text does not say. The code reports the loss on its own, since nothing is offset.
- How the forgiveness amount is divided between the spouses' separate tax liabilities (the page says each spouse's forgiveness "is applied only against the claimant's tax liability" and "determined separately"): not built, the method was not settled in the text read. The eligibility income itself is one joint figure (above).
- Splitting jointly owned property equally: stated, not built. The preparer enters each spouse's share.
- Per-spouse income on the PA-40 XML and the Schedule A, B, T pages: not built.

Tests: `paJointIncome.test.ts` (the three rules as rows, and through the estimate), `paForm.test.ts`, `paEstimate.dom.test.ts`.
