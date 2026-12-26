# Tax year 2026 returns

Bottom line: the app figures a 2026 federal return from the final 2026 forms and tables. Schedule 3-A is still an IRS draft, so its result is marked draft. The IRS has not opened e-file for 2026.

## What is in the code

| Part | File | Source |
| --- | --- | --- |
| Form 1040, line by line | `app/server/tax/authority/programs/federal/income-tax/form-1040-line-by-line.ts` | Form 1040 (2026), Schedules 8812, 1-A, 2 and SE, Form 8863. All final |
| Tax Table and EIC Table | `irs-table-method.ts`, same folder | Publication 1040 (2026), Aug 28, 2026 |
| Schedule 3-A | `schedule-3-a.ts`, same folder | IRS draft created 6/24/26, and T.D. 10064 |
| Pause switch for the rule | `refunded-credit-rule-setting.ts`, same folder | `VITA_REFUNDED_CREDIT_RULE`, see README |
| Amounts | `lib/policy-parameters/source/data/income-tax-parameters.json` | Rev. Proc. 2025-32 and the forms above, each with a quote |

## From intake to practice signing

- Intake asks for the tax year, 2026 or 2025. Without a choice it stays last year, as before.
- A 2026 return is calculated from the ages, the withholding and the income on the preparer's form. A missing age is refused with a plain message.
- The form lines are kept with the return under `form1040For2026`. The preparer and the reviewer see them line by line.
- Until the filer answers Schedule 3-A the refund is not stored. The screens and the printed copy show both results.
- The IRS has no production e-file schema for 2026, so the app builds its own review copy (`app/server/filing/taxYear2026Return.ts`). It says it is not an IRS file. The preparer attests to it, the reviewer checks it and the taxpayer practice signs it.
- Readiness always lists `efile_not_open_for_tax_year` for 2026, so a 2026 return cannot enter the e-file queue. `app/shared/taxYears.ts` holds that setting, what the year waits on and the date it was checked.
- Three practice households are 2026 returns: a family in North Carolina, a single worker in Pennsylvania and a retiree in New Mexico.
- A 2026 return with a Maryland address gets federal figures only. See the jurisdictions below.

## Pennsylvania, Philadelphia and Maryland

| Figure for 2026 | Value | Source read December 26, 2026 |
| --- | --- | --- |
| Pennsylvania income tax rate | 3.07% | Department of Revenue, REV-413(I), 2026 worksheet |
| Working Pennsylvanians Tax Credit | 10% of the federal earned income credit received | Act 45 of 2025, Sections 1603-W.2(c) and 1606-W.2. It applies to tax years beginning after December 31, 2024 |
| Pennsylvania tax forgiveness | $6,500, or $13,000 if married, plus $9,500 for each dependent child, in $250 steps | Personal Income Tax Guide, tables for tax years 2004 and later, and 72 P.S. 7304 |
| Philadelphia wage tax, resident | 3.74% through June 30, 3.735% from July 1 | City of Philadelphia Revenue Department, wage tax page |
| Philadelphia wage tax, nonresident | 3.43% through June 30, 3.425% from July 1 | Same page |

Waiting on Pennsylvania: the 2026 PA-40 booklet and Schedule SP. The state has also not said how its 10% credit works when part of the federal credit is not paid out under Schedule 3-A. The Pennsylvania page says both.

Waiting on Maryland: the 2026 resident booklet and tax table. Two 2026 Comptroller documents differ on the standard deduction. The estimated tax worksheet uses $3,350 and $6,700. The withholding guide uses $3,400 for one filer and gives no joint amount. The app does not pick one, so 2026 Maryland tax is not figured and the preparer's page says why.

No other jurisdiction's income tax is in the app for any year, except the credits already listed in the policy data.

## Questions only the client answers

Two parts of a 2026 return ask about a person's status. The app treats the answers as its most sensitive data.

| Question | Where it is | Who answers | Status of the wording |
| --- | --- | --- | --- |
| Citizen, national or lawfully authorized to work | Form 1040, page 1 | The filer and the spouse, each for themselves | Final form. The help text follows the IRS draft instructions |
| Line 7: wants the federal public benefit | Schedule 3-A | The filer, for the return | IRS draft created 6/24/26 |
| Line 8: citizen, national or qualified alien | Schedule 3-A | The filer, for the return. One spouse is enough | IRS draft created 6/24/26 |

- The questions come after the preparer calculates and before the preparer attests. Lines 7 and 8 are asked only when some credit would be paid out and the rule is in force.
- Each signer answers in their own account at `/client-questions/:id`. No staff role can answer. Nothing is prefilled.
- "I am not sure" is not sent or stored. The page stops and points to an immigration lawyer or an accredited representative.
- Answers are encrypted in `return_client_answers` (migration 0014) with the key in `VITA_PIN_KEY`. They are never in the return's form data, the logs, the audit log or any response. Callers get the date of the answer.
- Staff see the refund that results. "No" on line 7 and "no" on line 8 give the same figures, so staff cannot tell them apart.
- The review copy carries a keyed seal over each person's answers. A new answer clears the attestation, and the return is reviewed and signed again.
- With `VITA_REFUNDED_CREDIT_RULE=paused` only the work question is asked.

When the final Schedule 3-A or the final instructions come out, compare the wording in `app/shared/clientQuestions2026.ts` word for word.

## When the IRS opens 2026 e-file

Read the sources again, record the production schema version in `MEF_1040_SCHEMA_VERSION_BY_TAX_YEAR`, build the 2026 XML against the released schema, then remove 2026 from `NOTICES` in `app/shared/taxYears.ts`. Do not remove it before the XML is built: the review copy must never be sent.

## How it was checked

- Every row of the published 2026 Tax Table (2,062 rows, four columns) and EIC Table (1,405 rows, eight columns) is a test.
- Publication 596 (2026), Examples 1 and 2, are tests. Example 2 gives a credit of $6,807.
- The rule's own examples for Schedule 3-A are tests: $821, $3,021, $852 and $1,298.

The 2026 amounts carry `reviewStatus: unverified` until a person compares them with the IRS pages. IRS files could not be downloaded here, only read, so these records say `documentHashStatus: not_captured` in place of a file hash.

## How the calculation works

The 2025 calculation has followed the same steps since December 26, 2026, with its own amounts. See `2026-12-26-tax-year-2025-calculation.md`. Schedule 3-A and the education credit number check are for 2026 only.

- Age matters. Age 65 or older and blindness add to the standard deduction, and Schedule 1-A adds the senior deduction. The earned income credit with no child needs a filer aged 25 to 64.
- Each dependent's age decides the child tax credit (under 17), the $500 credit for other dependents and the earned income credit (under 19, or under 24 as a full-time student).
- The education credit is used before the child tax credit, as the forms do. Self-employment tax cannot be paid with the child tax credit.
- Either education credit brings up a check of Social Security numbers. For tax years after 2025, 26 U.S.C. 25A(g)(1) (Public Law 119-21, section 70606) allows no education credit without a number that is valid for work and was issued before the return due date, including extensions. The filer needs one, and so does a student who is not the filer or spouse. On a joint return, the draft Form 1040 instructions say one spouse is enough. The app does not hold these facts, so it asks a person to check. 2025 returns are not affected.
- The refund counts federal tax withheld.
- With 3 or more children, Schedule 8812 Part II-B is figured when the W-2 payroll taxes are known. Without them the lower amount is shown with a note.

## What the app does not ask about

Tips, overtime and car loan interest (Schedule 1-A), gifts to charity (line 12f), the business income deduction (line 13b), the refundable adoption credit (line 30), and the separated spouse rule for the earned income credit. The results list the ones that apply.
