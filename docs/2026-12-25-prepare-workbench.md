# Preparer workbench

Until now only the API could start a return from an intake. The browser had no screen for a preparer to enter household details, calculate, attest or link a spouse. These pages close that gap for the first half of the flow. The reviewer's checklist and advice screen is the next piece.

## Pages

| Path | Who | What |
|---|---|---|
| `/prepare` | preparer, quality reviewer, site coordinator, admin | The intakes to work: household, tax year, filing status, state and the return step. A preparer sees the ones assigned to them. The others see the site. Practice households carry a badge. |
| `/prepare/:intakeId` | same | The return form: taxpayer, spouse (joint only), address, wages, federal withholding, interest, other taxable income, dependents. Buttons: save, save and calculate, attest and build the Form 1040, link the spouse account. A list at the bottom says in plain words what is left before the return can be sent. |

The form takes dollars and writes cents, as stored returns do. Every field is checked before anything is sent: names, `123-45-6789` SSNs, ages 0 to 120, a 2 letter state, a 5 digit ZIP, money with at most 2 decimals, and the county when the state is Maryland. A practice household starts filled in from its made-up details. A real household starts with only what the intake holds.

## API

`GET /api/intake/queue` returns the rows above. A real household's row has no identity numbers. A practice household's row carries `prefill` (made-up SSNs in the 900-70 range, a made-up address, dependents and a spouse where the household has them). The practice households now carry those details.

## Not in this PR

- The reviewer's screen: the 18 item checklist and the advice (photo ID re-check and contact). The API exists.
- The ERO step and the e-file queue button in the browser. The Form 8879 page covers signing and the ERO PIN.
- Editing the intake itself, and a correction flow for a rejected return.

## Dependency

Save and calculate for a household outside Maryland needs the state-neutral calculation (PR 55). Without it the calculate step answers with an error for a household that names no Maryland county.

## State is a fixed choice (added after review)

A state typed as the full name ("Maryland") read as "not MD", so the return silently got federal tax only. Now:
- The workbench State field is a list of USPS codes (`app/shared/usStates.ts`: 50 states, DC, 5 territories), shown as "MD, Maryland". Nothing can be typed.
- `POST /api/returns/:id/calculate` answers 422 `STATE_NOT_RECOGNIZED` when the stored address state is present and is not one of those codes ("Maryland", "ZZ", "Penn"). A blank state keeps the old rule (federal only, or Maryland through the legacy county field).
- The form check says "Choose the state from the list" for any value outside the list.

Tests: `usStates.test.ts`, two new rows in the `apiContract` state table, `prepare.dom.test.ts` (select, no free text), `returnForm.test.ts` (ZZ refused).
