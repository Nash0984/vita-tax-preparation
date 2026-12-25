# Stage 6c: review, then advice, then signature

Source: Pub 5838 (Rev. 10-2026) sections 5-2 and 5-3, as quoted in the stage 6 plan: taxpayers are advised of their responsibility "before they sign the return. This must be done after the quality review process." The reviewer also re-checks the photo ID and contacts the taxpayer.

## What the old flow did

The taxpayer signed first and the review came last. Nothing recorded the advice, the ID re-check or the contact, and no check looked at the order.

## New order

1. The preparer attests. The server builds the XML.
2. A quality reviewer different from the preparer reviews with the 18 item checklist.
3. That same reviewer records the advice: `POST /api/quality-review/advice { returnId, idRechecked: true, contactMethod }`, `contactMethod` one of `in_person`, `phone`, `video`. The server stamps the time and stores `quality_review.advice` with the reviewer, the reviewed return hash, the ID re-check and the contact method. Audit event `VITA_TAXPAYER_ADVISED`.
4. The taxpayer, and the spouse on a joint return, sign.

## What the server refuses

| Case | Answer |
|---|---|
| Advice with no passing review of the current return | 422 `REVIEW_REQUIRED` |
| Advice by anyone but the reviewer who reviewed | 403 `NOT_REVIEWER` |
| Advice without the ID re-check, or with a missing or unknown contact method | 400 `ADVICE_INVALID` |
| Advice after a signature on the current return, made after the review | 409 `ADVICE_TOO_LATE` |
| Taxpayer or spouse signature before the advice | 409 `ADVICE_REQUIRED` |
| Form 8879 `sign` before the advice | 409 `ADVICE_REQUIRED` |
| A new review | Clears the earlier advice, so the order starts again |

## Readiness codes

`assertReadyForQueue` adds `taxpayer_advice` (missing, incomplete, tampered, for another reviewer or for an older review), `advice_before_review` and `signed_before_advice` (a verifying signature exists but none was made after the advice, even when the content is identical). The signature time is now stamped by the server, not by the database default, because these rules compare it.

## Not done

- Form 8879 `spouse-sign` carries the same guard once the spouse ceremony PR (53) is merged. This branch does not have that route yet.
- Review, advice and the ID re-check have no screen. The review queue page has no review checklist at all, so a reviewer can use only the API today.
