# Note for later: what a `rules-jawn` pin would need (2026-12-25)

A note only. It is not a condition for any stage. No pin, no copied values, no access to the `rules-jawn` repository. `lib/policy-parameters` stays the source.

## Facts from the owner, not checked here

- `rules-jawn` has no published release.
- 8 of its 15 VITA rule records lack a hashed quote.

This session did not read `rules-jawn`, so the figures above are repeated as given. The 15 and the 8 should be recounted at the commit a pin names.

## Figures a pin would need from `rules-jawn`

1. A release tag or commit hash to pin to. None exists today.
2. For each record it replaces: key, jurisdiction, unit, value, effective-from, effective-through, citation to a section, source URL, publication date, and a hashed quote (SHA-256 of the source document plus the supporting quotes).
3. A review state per record, matching `reviewStatus` here (`unverified` or `verified`).
4. A rule for records with no hashed quote: keep them out of the pin, or load them marked `unverified`.

## Records here that a pin would touch

Counts from the five JSON files in `lib/policy-parameters/source/data/` on main at 93e7f39. "Evidence" means the record carries `sourceEvidence` (hash and quotes). None is marked `verified`.

| File | Jurisdictions | Records | With evidence |
| --- | --- | --- | --- |
| `income-tax-parameters.json` | US 24, DC 1, MD 2, CA 5, PA 3, PHL 4 | 39 | 4 |
| `maryland-income-tax-parameters.json` | MD | 2 | 2 |
| `maryland-state-tax-tables.json` | MD | 2 | 2 |
| `federal-benefit-parameters.json` | US 45 and 11 territory or Alaska and Hawaii scopes | 83 | 3 |
| `new-york-snap-parameters.json` | NY, NYC | 2 | 0 |

Total 128 records, 11 with evidence. A pin that replaced records lacking a hashed quote would lower the evidence here, so those should stay.

## Before any pin

- Compare each replaced value with the value here, in a test, and fail on a difference.
- Keep every date lookup test from `parameterProvenance.test.ts` green against the pinned source.
- Keep `approvalStatus` and `reviewStatus` unapproved until a person approves them.
