# Stage 5b: dated parameters and lookup by date (2026-12-25)

Approach follows PolicyEngine's practice: every parameter has a cited source and an effective period, and tests are tables with one row for each date boundary. Scope is federal, Maryland and Pennsylvania (with Philadelphia, California and DC records already in the data). Maryland is one jurisdiction among several. This is not a full set of tax rules.

## What a record carries

`lib/policy-parameters/source/data/*.json`, schema in `parameterModel.ts`:

| Field | Meaning |
| --- | --- |
| `citation` | The provision or document the value comes from. |
| `sourceUrl` | Where to read it. |
| `publishedOn` | Date the cited document was published (YYYY-MM-DD). |
| `publishedOnStatus` | `"unknown"` when the publication date has not been found. A record has one or the other. |
| `effectiveFrom`, `effectiveThrough` | First and last day the value applies. `effectiveThrough` may be null for open-ended. |
| `status` | `approved`, `pending` or `rejected`. Only `approved` is used. |
| `sourceEvidence` | Optional: document hash, quotes, `reviewStatus`. |

## Lookup by date

- Package: `getIncomeTaxPolicyRecordAsOfDate(key, jurisdiction, asOf)` and `listIncomeTaxPolicyRecordsAsOfDate(asOf, jurisdiction?)`. No record, two records or a bad date raise `ManualReviewRequiredError`. Nothing guesses a value.
- Route: `GET /api/vita/parameters/:key?asOf=YYYY-MM-DD&jurisdiction=US` and `GET /api/vita/parameters?asOf=YYYY-MM-DD[&jurisdiction=PA]`, for any signed-in user. The date is required. There is no default of "today". Answers: 200, 400 (bad date, key or field), 404 `PARAMETER_NOT_IN_FORCE`, 409 `PARAMETER_AMBIGUOUS`.

## Tests

`lib/policy-parameters/source/dated-parameters.test.ts` (20 table rows plus generated checks) and `app/tests/vita/parameters.routes.test.ts` (16).

- Hand-written table: the year turns on December 31 and January 1 for federal, Maryland and Pennsylvania records, and the Philadelphia wage tax changes on July 1.
- Generated from the data: every approved record answers on its first and last day, and not on the day before or after. No two approved records for one key and jurisdiction overlap.
- A ratchet in `data/source-gaps.json`: records without `publishedOn`, and records whose citation names no specific provision. The list may shrink and may not grow. A new record must give a publication date and a specific citation, and a stale entry fails the test.

## Gaps (honest list)

- All 43 existing income-tax records have `publishedOnStatus: "unknown"`. Publication dates were not guessed. Someone needs to read each source and fill them in.
- 9 records have a citation that names no specific provision:
- `DC|dc.income_tax.eitc.childless_income_limit_inclusive_cents.2025|2025-01-01`
- `MD|md.income_tax.brackets.2025|2025-01-01`
- `PA|pa.working_pennsylvanians_tax_credit.federal_eitc_percent|2025-01-01`
- `PHL|philadelphia.wage_tax.nonresident_rate|2024-07-01`
- `PHL|philadelphia.wage_tax.nonresident_rate|2025-07-01`
- `PHL|philadelphia.wage_tax.resident_rate|2024-07-01`
- `PHL|philadelphia.wage_tax.resident_rate|2025-07-01`
- `US|federal.income_tax.brackets.2024|2024-01-01`
- `US|federal.income_tax.standard_deduction.2024|2024-01-01`
- The citation conflicts for Pennsylvania and Maryland are in the source-conflict register (separate note).

## rules-jawn: needed later, not now

The owner decided not to pin to `rules-jawn` (`Nash0984/benefit-and-tax-rules`) yet: it has no published release. A later pin would need these figures from it, today kept here: federal brackets, standard deduction, CTC and the earned-income limit, EITC tables, EITC investment income limit, AMT, education credit phase-outs, filing requirements; Maryland brackets, worksheets and the state tax table; Pennsylvania flat rate, Tax Forgiveness (Schedule SP) and Working Pennsylvanians credit. The owner's earlier review found that 8 of 15 VITA rule records there lack a hashed quote. That count was not re-checked here.
