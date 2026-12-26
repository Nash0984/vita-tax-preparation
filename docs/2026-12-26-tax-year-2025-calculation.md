# Tax year 2025: calculation corrected

The 2025 calculation now follows the 2025 Form 1040 line by line, as 2026 does. Before December 26, 2026 it gave wrong amounts for people 65 or older, for some dependents, and for the refund saved with a return.

## What was wrong, with one household for each fix

The households are made up. "Refund" is after federal tax withheld.

| Fix | Household | Before | After |
|---|---|---|---|
| Extra standard deduction at 65 or blind, and the senior deduction | Single, 68, pension $21,000, interest $900, $1,200 withheld | Tax $618, refund $582 | Tax $0, refund $1,200 |
| Child tax credit stops at 17, and $500 for other dependents | Head of household, wages $45,000, child of 17, $3,000 withheld | Credit $2,200, refund $3,843.33 | Credit $500, refund $2,139 |
| Child age for the earned income credit | Head of household, wages $25,000, child of 20 who is not a student, $1,000 withheld | Earned income credit $4,064.33 | $0 |
| Filer age for the earned income credit with no child | Single, 22, wages $9,000 | Earned income credit $649 | $0 |
| 15% limit on the refunded child tax credit with 3 children | Head of household, wages $10,000, 3 children | Refunded credit $5,100 | $1,125 |
| Child tax credit and self-employment tax | Head of household, one child, $20,000 self-employment | Credit $2,200, $500 of it against self-employment tax | Credit $1,700, all refunded |
| Tax withheld in the saved refund | Single, wages $38,000, $3,000 withheld | Saved refund $0 | Saved refund $565 |

The estimate page already counted tax withheld. Only the saved return left it out (`POST /api/returns/:id/calculate`). For a Maryland address the saved refund also mixed in Maryland tax. It is now the Form 1040 refund alone.

Other changes that come with the form lines:

- The earned income credit is the EIC Table amount, in whole dollars. The credit lookup uses the table for 2025 too.
- Schedule SE has its $400 floor and the $176,100 social security limit, and earned income is after half of self-employment tax.
- The return page, the review page, the printed copy and the filing XML show the stored lines. Before, the printed copy of a calculated 2025 return showed $0 credits.
- A return with a missing age is refused, with the name of the person whose age is missing.

## Maryland

From the 2025 Resident Booklet: $1,000 more exemption for each filer who is 65 or older, and again if blind (Instruction 10). A dependent of 65 or older counts twice. Maryland's earned income credit leaves out the federal minimum age, so a filer of 22 keeps it (Instructions 18 and 19).

## Pennsylvania

The Pennsylvania pages take the federal earned income credit as a typed amount and tax income at a flat rate. Nothing there used the wrong 2025 figures.

## Sources, read December 26, 2026

- 2025 Form 1040, Schedules 1-A, 8812 and SE, Form 8863, and the 2025 Form 1040 instructions with both tables (irs.gov/pub/irs-prior).
- Publication 596 (2025), Rules 8 and 11 and both detailed examples.
- Revenue Procedure 2024-40, section 2.15(3): $1,600, or $2,000 if unmarried. Public Law 119-21, section 70103: the $6,000 senior deduction.
- 2025 Maryland Resident Booklet, Instructions 10, 18 and 19.

Every row of the 2025 Tax Table and the 2025 EIC Table (1,374 rows, eight columns) is a test, with the Standard Deduction Chart and Publication 596, Example 2 ($6,498). The new amounts carry `reviewStatus: unverified` until a person compares them with the forms.

## For later

- Tax year 2024 has the same gaps. Only the estimate page and older test data use it.
- The filing XML does not carry Schedule 1-A or the other schedules. Sending to the IRS is off.
- The preparer's page does not ask about blindness, full-time students or disability. The results list what to check by hand.
- Maryland's senior tax credit and pension exclusion are not figured.
- `calculateEligibilityWithHybridVerification` and `optimizeTaxCredits` in the rules engine keep their own older credit formulas. No page or route calls them.
