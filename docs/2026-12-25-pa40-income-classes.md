# PA-40 income classes: the generator now keeps them apart

The generator added all eight classes with signed amounts and floored the sum at zero. A loss on one line reduced income on another.

## The rule, with sources (read 2026-12-25)

| Source | Text |
|---|---|
| 2025 PA-40 form, line 9 | "Total PA Taxable Income. Add only the positive income amounts from Lines 1c, 2, 3, 4, 5, 6, 7, and 8. DO NOT ADD any losses reported on Lines 4, 5, or 6." |
| 2025 PA-40 instructions (PA-40 IN), income lines | "Under PA law, losses may only be reported on Lines 4, 5, and 6." and "You may not offset income in one PA income class with a loss in any other PA income class. You cannot carry forward or carry back gains or losses to other tax years." |
| PA-40 IN, line 9 | "Add only the positive income amounts from Lines 1c through 8. Do not add, subtract, or take losses into consideration." |
| PA-40 IN, line 4 | "You may offset your own income in this class against your own loss or losses from other business activities." |
| 61 Pa. Code section 121.13 | (a) no offset of a gain in one class with a loss in another class. (b) "If a person experiences a net loss in an income class he should enter a zero on the appropriate line of Form PA-40." |

URLs:
- https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforindividuals/pit/documents/2025/2025_pa-40in.pdf
- https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforindividuals/pit/documents/2025/2025_pa-40.pdf
- https://www.pacodeandbulletin.gov/Display/pacode?file=/secure/pacode/data/061/chapter121/s121.13.html

## What changed

- Line 9 total adds only the positive amount of each class. A loss on line 4, 5 or 6 stays visible on its own line and counts as zero.
- A negative amount on lines 1, 2, 3, 7 or 8 throws `PennsylvaniaIncomeClassError`, because PA allows a loss only on lines 4, 5 and 6.
- The estimate request accepts whole-dollar losses on `netBusinessProfit`, `netGainFromProperty` and `rentalRoyaltyIncome`, and refuses a negative amount on every other class.
- The estimate page lets the three loss lines go negative and says a loss never reduces another class. The PDF line 9 label now reads "positive amounts on lines 1c to 8 only".

## Not done

- Spouses on a joint return: PA does not let one spouse's loss offset the other's gain in the same class (PA-40 IN, "REPORTING INCOME, GAINS, AND LOSSES ON LINES 4, 5, AND 6"). The generator takes one amount per class with no spouse split, so a preparer must enter each class as the sum of each spouse's positive net amount and treat a spouse's net loss as zero. Per-spouse inputs need their own change.
- The PA XML schema may need a loss indicator for lines 4, 5 and 6. The XML still writes the signed amount. This stays until the PA e-file specification is read.
