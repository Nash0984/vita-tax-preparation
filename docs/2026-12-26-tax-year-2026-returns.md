# Tax year 2026 returns

Bottom line: the app figures a 2026 federal return from the final 2026 forms and tables. Schedule 3-A is still an IRS draft, so its result is marked draft. The IRS has not opened e-file for 2026.

## What is in the code

| Part | File | Source |
| --- | --- | --- |
| Form 1040, line by line | `app/server/tax/authority/programs/federal/income-tax/form-1040-tax-year-2026.ts` | Form 1040 (2026), Schedules 8812, 1-A, 2 and SE, Form 8863. All final |
| Tax Table and EIC Table | `irs-table-method.ts`, same folder | Publication 1040 (2026), Aug 28, 2026 |
| Schedule 3-A | `schedule-3-a.ts`, same folder | IRS draft created 6/24/26, and T.D. 10064 |
| Pause switch for the rule | `refunded-credit-rule-setting.ts`, same folder | `VITA_REFUNDED_CREDIT_RULE`, see README |
| Amounts | `lib/policy-parameters/source/data/income-tax-parameters.json` | Rev. Proc. 2025-32 and the forms above, each with a quote |

## How it was checked

- Every row of the published 2026 Tax Table (2,062 rows, four columns) and EIC Table (1,405 rows, eight columns) is a test.
- Publication 596 (2026), Examples 1 and 2, are tests. Example 2 gives a credit of $6,807.
- The rule's own examples for Schedule 3-A are tests: $821, $3,021, $852 and $1,298.

The 2026 amounts carry `reviewStatus: unverified` until a person compares them with the IRS pages. IRS files could not be downloaded here, only read, so these records say `documentHashStatus: not_captured` in place of a file hash.

## How 2026 differs from the 2025 calculation

The 2025 calculation is unchanged. For 2026 only:

- Age matters. Age 65 or older and blindness add to the standard deduction, and Schedule 1-A adds the senior deduction. The earned income credit with no child needs a filer aged 25 to 64.
- Each dependent's age decides the child tax credit (under 17), the $500 credit for other dependents and the earned income credit (under 19, or under 24 as a full-time student).
- The education credit is used before the child tax credit, as the forms do. Self-employment tax cannot be paid with the child tax credit.
- The refund counts federal tax withheld.
- With 3 or more children, Schedule 8812 Part II-B is figured when the W-2 payroll taxes are known. Without them the lower amount is shown with a note.

## What the app does not ask about

Tips, overtime and car loan interest (Schedule 1-A), gifts to charity (line 12f), the business income deduction (line 13b), the refundable adoption credit (line 30), and the separated spouse rule for the earned income credit. The results list the ones that apply.
