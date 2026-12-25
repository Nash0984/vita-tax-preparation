# Stage 6d: reject notice clock and re-signature limits

Source: Pub 5838 (Rev. 10-2026), chapter 6, as quoted in the stage 6 plan. The text was compared with the irs.gov copy earlier in this work (114 of 115 chapter 5 and 6 sentences match, markup only).

## Clock

- A MeF acknowledgement that settles a return as rejected sets `rejected_at` to the recording time and `reject_notice_due_at` to 24 hours later (migration 0011).
- `rejectNoticeStatus` reports `due` up to and including 24:00, `overdue` from 24:01, `advised` or `advised_late` once staff record the contact, and `not_rejected` otherwise.
- A rejected return with no due time (rejected before the migration) reads as overdue with reason `no_due_time`. No time is invented.
- `GET /api/efile/rejected?overdue=true` lists rejected returns oldest due first, only the overdue ones with the filter. `GET /api/efile/:returnId/status` carries `rejectNotice`.
- `POST /api/efile/:returnId/reject-notice-advised` records who told the taxpayer and when. Once per rejection, audit event `VITA_REJECT_NOTICE_ADVISED`. A new rejection clears an earlier record.
- Roles: preparer, quality reviewer, site coordinator, admin. Taxpayers get 403.

## Re-signature limits

`resignatureRequired(original, corrected)` returns the figures that went over: Total income and AGI by more than $50, or Total tax, Federal income tax withheld, Refund and Amount you owe by more than $14. A missing or non-finite figure on either side counts as over. Boundary tests cover 50 and 51, 14 and 15, up and down.

The function is not wired into a flow. Every edit and every recalculation already voids the XML, the review and the signature (`voidFilingApprovals`), so a correction always needs new signatures. Allowing a resend inside the limits would weaken that, so it waits for an owner decision. The stored return also lacks Total income and withholding as separate columns, so today the function would report them as missing.

## Not done

- The e-file dashboard shows no overdue filter yet. The API is ready.
- Rows rejected before migration 0011 stay overdue until staff record the contact.
