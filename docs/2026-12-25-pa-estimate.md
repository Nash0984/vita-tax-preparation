# Pennsylvania in the flow, step 1: PA estimate route (2026-12-25)

`POST /api/vita/pa-estimate` (staff) returns a whole-dollar Pennsylvania estimate from the existing PA-40 generator's calculation: flat rate, Schedule SP tax forgiveness, Working Pennsylvanians Tax Credit, resident credit, and the Philadelphia wage tax. Nothing is saved or sent. Code: `app/server/vita/tools/paEstimate.ts`.

## Choices

- Every parameter comes from the dated policy data. TY2025 has approved Pennsylvania parameters. 2024 and 2026 return 422 `MANUAL_REVIEW_REQUIRED`.
- The resident credit, the federal EITC figure and the Schedule SP inputs have no default. The caller states them, 0 included. The generator already refuses a missing one.
- Business profit, property gain, rent and trust income accept 0 or more. Pennsylvania keeps income classes apart, and the generator adds them, so a loss is refused instead of netted. That netting behaviour in the generator is not changed here and should be checked against the PA-40 instructions.
- Philadelphia wages must be given for both halves of the year (the rate changed on July 1).
- Citations are the Pennsylvania entries from the citation registry, still labelled unapproved (conflicts C1 and C2).

## Next steps for Pennsylvania

2: a screen for the estimate. 3: a PA-40 return record (table, storage, routes). 4: generate the PA-40 PDF and XML from a stored record. The e-file path for Pennsylvania is not in scope until the owner enables IRS and state transmission.

## Step 2 (this PR): the screen

`/pa-estimate` (staff roles, same as `/calculator`) posts to the route and shows the result, the Philadelphia part when ticked, and the citations with a "Not yet checked" badge. The filing category starts empty and the button stays disabled until one is chosen, so Schedule SP is never assumed. Only 2025 is offered because only 2025 has approved Pennsylvania parameters. There is no navigation link yet, matching `/calculator`.

## Step 3: the PA-40 return record

Migration `0010_pa_tax_returns.sql` adds table `pa_tax_returns`: one row per federal return and tax year, with the staff input and the server-computed result as JSON, `created_by`, `retain_until` (end of the next year, like the other filing records), row-level security by tenant, and a unique key on tenant, return and year. Status is `draft` only. `retain_until` lets the seasonal deletion job (stage 7) remove it with the return.

Routes at `/api/pa-returns` (staff, `authorizeReturn` on the linked federal return): `POST /`, `GET /?federalReturnId=`, `GET /:id`, `PUT /:id`. The server computes the result. A client cannot send one. 409 `PA_RETURN_EXISTS` for a second record in a year, 422 `MANUAL_REVIEW_REQUIRED` for a year without approved parameters, 422 `TAX_YEAR_FIXED` when an update changes the year. Another tenant's record is a 404.

Not yet: the screen to save and open a record, PA-40 PDF and XML from a stored record, and any state transmission (held by the owner).
