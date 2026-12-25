# Stage 6b: failed review returns the return to the preparer (2026-12-25)

Source: IRS Publication 5838 (Rev. 10-2026), sections 5-2 and 5-4: "If any errors are found or if the Form 13614-C is incomplete, the quality reviewer must discuss the errors with the original preparer, return the tax return to the original preparer for correction, and then complete a quality review again."

Builds on 6a (PR 37). This PR is based on the 6a branch so the diff shows only 6b. When 6a merges, retarget this PR to main.

## What changed

- A failed checklist (422 `CHECKLIST_FAILED`) opens `quality_review.returnedToPreparer` with the time, the reviewer id and the failed item ids. It also voids the filing approvals: the XML is cleared, the e-file status returns to `draft` and the preparer attestation is cleared. The reviewer's free-text reasons stay on the stored checklist. The audit event `VITA_QUALITY_REVIEW_FAILED` carries item ids only.
- Until the preparer attests again, a new review is refused with `NO_PREPARER` (existing rule). The taxpayer must sign the rebuilt return again (existing rule).
- A later passing review closes the record by setting `resolvedAt`.
- `assertReadyForQueue` lists `returned_to_preparer` while the record is open. If the record is deleted, the stored failed checklist still blocks through `quality_review_checklist`.
- Separation of duties is unchanged: the preparer cannot review. The same reviewer may review again, as the publication says the reviewer completes a quality review again.

## Not in 6b

6c ordering (waits on the Form 8879 ceremony wiring), 6d reject notice clock and re-signature thresholds, 6e joint signatures, any screen.
