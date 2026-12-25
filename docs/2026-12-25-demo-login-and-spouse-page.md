# Practice sign-in on the Login page, and the spouse on the signing page

## Practice sign-in

`/login` shows a Practice sign-in card when `GET /api/auth/demo/status` answers `enabled: true` with a list of personas. Anything else hides it: a 404, `enabled: false`, a missing flag, the string `"true"`, an empty or non-list persona set. The server already answers 404 unless `VITA_DEMO_MODE=on` and refuses to turn it on beside an IRS endpoint or EFIN, so a deployment that can send returns never shows the card. One button per persona. A click signs in, refreshes the session and goes to the taxpayer's dashboard or the preparers' list at `/prepare`. A failure shows the server's message and stays on the page.

## The spouse on the signing page

The signature step before this change signed only as the filer, so the spouse on a joint return had no screen for the record level signature the e-file gate checks (the Form 8879 page was already available to the spouse).

- `GET /api/returns` now carries `signerRole` on each return: `taxpayer` for the filer, `spouse` for the linked spouse, `null` for staff.
- `/consent/:id` reads it. For the spouse it says so, gives no e-file consent (that belongs to the filer) and posts only `/api/signature` with `signerRole: "spouse"`. The filer's flow is unchanged.
- The taxpayer dashboard link reads "Review and sign the joint return" for the spouse.

As before, the server answers 409 `ADVICE_REQUIRED` until the quality reviewer has advised the taxpayer, and the page shows that message.
