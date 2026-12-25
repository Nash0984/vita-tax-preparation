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
