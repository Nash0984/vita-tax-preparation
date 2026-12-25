# Quality review page

`/review/:returnId` is the reviewer's screen. The checklist and the advice step had only an API. The page uses the existing routes and adds none.

## What it shows

- The return as filed: names, ages, SSNs masked to the last four until the reviewer asks to see them, address, filing status, figures, dependent count. The reviewer needs the SSNs to check the identifiers (checklist item 6), so the reveal is one button.
- The 18 item checklist from Pub 5838 section 5-3 (Pub 4012 wording, read from `shared/qualityReviewChecklist.ts`, the file the server checks against). Each item has Pass, Fail, and Not applicable only where the publication allows it. Fail and Not applicable ask for a reason of at least 10 characters. The page names every unanswered item before it sends anything.
- After a passing review, the advice form: a checkbox that the photo ID was checked again, how the taxpayer was contacted (in person, phone, video), and a button. Until then the form is hidden. After it, the page says the taxpayer can sign.
- The list of what is still missing before the return can be sent, in plain words.

## Where it is linked

The intake list at `/prepare` shows a Review link to a quality reviewer, site coordinator or admin once a return exists. A preparer does not see it.

## Server answers the page shows as they come

`SOD_VIOLATION` (the preparer cannot review their own return), `CHECKLIST_FAILED` (sent back to the preparer), `NOT_REVIEWER`, `REVIEW_REQUIRED`, `ADVICE_TOO_LATE`.

## Not in this PR

- Reading Form 13614-C or the source documents on the page. Checklist items 3 to 5 depend on paper or scanned forms the system does not hold.
- A screen that shows a failed review's reasons to the preparer. The preparer sees the return in `returned_to_preparer` state in the readiness list.
