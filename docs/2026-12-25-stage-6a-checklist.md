# Stage 6a: quality review checklist as data (2026-12-25)

Source: IRS Publication 5838 (Rev. 10-2026), section 5-3, the Quality Review Checklist from Publication 4012. "Reviewers must address every question on the Quality Review Checklist."

## What changed

- `app/shared/qualityReviewChecklist.ts`: the 18 items as data (id, the publication's wording, whether "not applicable" is allowed) and `evaluateChecklist`, which returns `passed`, `failed`, `incomplete` or `invalid`.
- `POST /api/quality-review` now needs `checklist`: one answer per item. `pass`, `fail` (reason required) or `not_applicable` (only for items that may not apply to a return, reason of 10 characters or more).
- 400 `CHECKLIST_INVALID`: no list, an unanswered item, an unknown or duplicate item, a bad answer, a missing reason, or `not_applicable` on an item that applies to every return. Nothing is stored.
- 422 `CHECKLIST_FAILED`: the reviewer is allowed to review, and at least one item failed. The answers are stored with outcome `failed`, a required audit event `VITA_QUALITY_REVIEW_FAILED` is written, and the review is not recorded.
- A passing checklist is stored in `federal_tax_returns.quality_review.checklist` with the reviewer id and the hash of the exact return content. No new column or migration.
- `assertReadyForQueue` lists `quality_review_checklist` as missing unless the stored checklist passed, belongs to the reviewer on the attestation, matches the attestation's return hash, and still evaluates as passed.

## Fail closed

An absent, partial, tampered, stale or failed checklist blocks the queue. A later failed review blocks the queue even when an earlier review passed. Reviewer identity (not the preparer), reviewer certification and the review hash checks are unchanged and still run first.

## Text of the items

Compared on 2026-12-25 with irs.gov/pub/irs-pdf/p5838.pdf (Rev. 10-2026). 17 items match the publication's wording after whitespace and quote normalisation. Item `form_13614c_pages_answered` joins the publication's three sub-bullets (discussed with the taxpayer, corrected, notated on Form 13614-C) into one sentence.

## Not in 6a

- Return-to-preparer state and correction loop (6b).
- Taxpayer contact, ID re-check record and review, advise, sign ordering (6c, waits on the Form 8879 ceremony wiring).
- Reject notice clock and re-signature thresholds (6d). Joint-return signatures (6e).
- The checklist screen. The review queue page does not call this endpoint yet, so no screen changed.
- OpenAPI request body schema. The contract still lists operations only.
