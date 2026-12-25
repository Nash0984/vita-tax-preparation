# Stage 4b: intake interview (2026-12-25)

Replaces the two-form `VitaIntake` page with a one-question-per-screen interview. Branch `claude/stage-4b-intake`, from main.

## What it does

- Asks 7 questions: name, filing status, dependents, income types, amounts, situations, review. The amounts question is skipped when "No income" is chosen.
- Shows "Question N of M". Focus moves to the question heading on each step.
- Choices sit in a `fieldset` with a `legend`. Every input has a label. Each error shows as an `alert` next to its field and sets `aria-invalid`.
- A failed save keeps every answer on screen, shows what failed and allows a retry.
- After saving, lists the documents to bring, built from the answers (`documentChecklist`).

## What it saves

`POST /api/intake` is unchanged. It stores names, filing status, dependents and three income totals. Income types, situations and the document list are not saved. The page says the list comes from the answers.

## Not ported from jawnmono1 `GuidedTaxIntake`

- Benefits cross-enrollment screening. It needs the separate, case-scoped consent (stage 7).
- Language preference and interpreter request. Needs a server field. Open item.
- Child ages, childcare cost and tuition amounts. The server has no fields for them.
- Tax years before the current one.

## Checks

- `tests/vita/intakeInterview.test.ts`: 37 tests on validation, steps, payload and checklist.
- `tests/frontend/intake.dom.test.ts`: 10 tests on focus, labels, errors, back, no-income path, payload and failed save.
- Not checked: contrast and a screen reader run. The page uses the shared `ui-lite` styles. A person should run both before a demo.

Assumptions unchanged: TY2025, federal plus Maryland plus Pennsylvania, written training tracks.

## Returning-client carryforward

Server side only, in a separate PR. Migration `0009_ssn_blind_index.sql`, routes under `/api/carryforward`. Threat model: `docs/2026-12-25-carryforward-threat-model.md`. There is no staff screen yet.

## Review queue improvements

`ReviewQueue` page, in a separate pull request.

- Shows the IRS status banner from `/api/vita/mef-status`: "IRS transmission is off" in this build. If the status cannot be read, a warning says not to assume returns can be sent and offers "Check again". The queue still loads.
- Filters with counts: All, Needs review, Ready to sign or queue, Rejected, Sent or accepted. Buttons carry `aria-pressed`. "Showing N of M" is announced politely. A filter with no returns says so.
- Toasts no longer say a return was queued "to the IRS".
- Tests: 4 for the filter module (`tests/vita/queueFilters.test.ts`), 9 for the page (`tests/frontend/reviewQueue.dom.test.ts`): access refusal, banner, filters, empty states, load error, status error and retry, separation-of-duties refusal, other failure.
- Not done: contrast and a screen reader run. Sorting is the server order.

