# Fixes from the browser walkthrough (2026-12-25)

A demo stack (local PostgreSQL, production build, demo sign-in) was driven in Chromium from sign-in to the stop at the disabled IRS step, for one single and one joint practice household. Seven defects showed up. Four are fixed here. Two were fixed in the demo-persona PR. One is open.

## Fixed here

| What the screen did | Cause | Fix |
| --- | --- | --- |
| Taxpayer dashboard, queue and e-file pages showed a $4,929.51 refund as $492,951.00 | Returns store money in cents. The pages formatted it as dollars. | `formatCents` for the stored refund on all three pages. |
| The taxpayer was told "Your return passed review" before any review | The list mapped e-file status `ready` (Form 1040 built) to "reviewed" | `ready` reads "prepared" until a quality review with outcome `passed` is recorded. The queue page's "Needs review" and "Ready to sign or queue" filters now match the Pub 5838 order. |
| Queue for e-file with IRS transmission off said "Something went wrong. Please try again." | The refusal body had no `error` object, so the client used its generic text. | Submit and retry refusals add `error` (code `IRS_TRANSMISSION_OFF` or `EFILE_REFUSED`, plain message) and keep the old fields. The page shows "Nothing was sent." |
| "IRS e-file system: no problem found at the last check (Jan 1, 1970)" | No check had run, so the stored time was the epoch | The banner says "has not been checked yet". |

## Fixed in the demo-persona PR

- The demo reviewer got 403 `CERTIFICATION_REQUIRED` on the first review. Staff personas now get a made-up practice certification.
- A joint return could not be signed by a spouse in the demo: no spouse account existed, and the spouse persona would have landed on a staff page. A `demo.spouse` persona exists, every persona is created on the first sign-in, and the spouse starts on the dashboard.

## Fixed after the walkthrough

- The taxpayer dashboard listed each waiting intake as "2025 tax return", so the five practice households looked the same. `GET /api/intake` now returns `label` (the made-up household name) for practice households only. Real intakes carry `label: null`, because that list shows workflow facts and nothing about a household. The dashboard writes "2025 tax return for Pat Practice-Single" on intake and return cards.

## Tests

`returnSummary.test.ts` (status), `formatCents.test.ts`, `efileResponse.test.ts` (body of a refusal), `reviewQueue.dom.test.ts` (nothing-was-sent note, refund), `efileDashboard.dom.test.ts` (refund, never-checked banner). The taxpayer dashboard's refund line shares `formatCents` and has no page test of its own.

## Correction: the "reviewed" status read the wrong field

PR 62 made `ready` read "reviewed" only after a passed quality review, but it read `qualityReview.outcome`. The review is stored at `qualityReview.checklist.outcome`. After PR 62 no return ever read "reviewed", so the queue page showed no "Queue for e-file" button. Found by rerunning the browser walkthrough on merged code. The unit test used an invented shape, so it passed.

Fixed: the status reads `qualityReview.checklist.outcome`. The unit test now uses the stored shape (and shows a top-level `outcome` does not count), and a real-PostgreSQL test runs prepare, attest and a passing review through the API and checks the list says "prepared" before and "reviewed" after.
