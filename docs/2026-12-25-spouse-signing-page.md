# The spouse on the signing page


The signature step before this change signed only as the filer, so the spouse on a joint return had no screen for the record level signature the e-file gate checks (the Form 8879 page was already available to the spouse).

- `GET /api/returns` now carries `signerRole` on each return: `taxpayer` for the filer, `spouse` for the linked spouse, `null` for staff.
- `/consent/:id` reads it. For the spouse it says so, gives no e-file consent (that belongs to the filer) and posts only `/api/signature` with `signerRole: "spouse"`. The filer's flow is unchanged.
- The taxpayer dashboard link reads "Review and sign the joint return" for the spouse.

As before, the server answers 409 `ADVICE_REQUIRED` until the quality reviewer has advised the taxpayer, and the page shows that message.
