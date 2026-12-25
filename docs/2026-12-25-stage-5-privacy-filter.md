# Stage 5a: one privacy filter (2026-12-25)

Source: `tax-roundtable-companion-site`, `artifacts/api-server/src/lib/privacy.ts` (same patterns, one copy here).

## What it does

`app/shared/privacy.ts` finds Social Security numbers and ITINs (dashed, spaced, dotted or nine digits in a row), employer ID numbers, email addresses and phone numbers. `findPersonalDetails` names the kinds found. `containsPersonalDetails` answers yes or no. One module serves the server and the browser.

Text that matches is refused before it is sent, searched or stored. The message names the rule and never repeats the text.

## Where it applies

| Place | Behavior |
| --- | --- |
| `GET /api/vita/search` (public help search) | 400 `PERSONAL_DETAILS`. The query is not logged. |
| Help pages: chat, counselor assistant, knowledge base | Refused in the browser before any request. |
| `POST /api/efile/:returnId/correct` `reason` | 400 `PERSONAL_DETAILS`. Reason limited to 1,000 characters. |
| Review queue correction note | Refused in the browser. |
| Post-filing cases: `summary`, `description`, `escalationReason`, `resolutionSummary` and case notes | 400 `PERSONAL_DETAILS`. |

## Limits

- Names and street addresses are not detected.
- Nine digits in a row count as a taxpayer ID even when they are not. A false refusal costs one retyped question.
- Fields meant to hold a name or number (intake name, SSN entry for the carryforward index, SSN on the return) do not use this filter.
- Consent text, document upload names and other free text were not reviewed. A review of every free-text field is open.

## Tests

`tests/vita/privacy.test.ts` (filter, 24), `tests/vita/helpSearchPrivacy.test.ts` (route, 8), page tests in `answers.dom.test.ts` and `reviewQueue.dom.test.ts`, and a PostgreSQL case in `postFiling.postgres.test.ts`.
