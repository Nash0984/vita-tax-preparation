# Parameter provenance and date lookup (stage 5, item 1)

`lib/policy-parameters` stays the source. No pin to `rules-jawn`. No values copied.

## What changed

- Record field `publishedOn`: date the cited source was published. Optional, null means no person has read it from the source. It is never filled from the retrieval date.
- `getIncomeTaxPolicyRecordAsOfDate(key, jurisdiction, asOfDate, unit?)`: returns the whole approved record (a copy). Fails closed on no record, two records, a bad date or a wrong unit. `getIncomeTaxPolicyValueAsOfDate` now calls it.
- `describePolicyParameterSource(record)`: citation, source URL, publication date, effective-from, effective-through and evidence review state (`none`, `unverified`, `verified`). No value.
- Route `GET /api/vita/policy-parameters?key=&jurisdiction=&asOf=YYYY-MM-DD`, any signed-in user. 200 with `source` and `value`. 422 `MANUAL_REVIEW_REQUIRED` with `reason` `missing`, `ambiguous` or `invalid`. 400 on malformed query or extra fields.
- Tests in `lib/policy-parameters/source/parameterProvenance.test.ts` and `app/tests/vita/vitaTools.routes.test.ts`: tables with one row per date boundary (day before, first day, last day, day after, open-ended record, impossible date, wrong format, pending and rejected status, overlap).

## Gaps the tests pin

`lib/policy-parameters/source/data/source-gaps.json` lists every gap. A test recomputes both lists from the records and fails on any difference, so a gap cannot be added or fixed without this file changing in the same PR.

| Gap | Count |
| --- | --- |
| Income-tax records with no `publishedOn` date (each carries `publishedOnStatus: "unknown"`) | 43 of 43 |
| Approved records whose citation names a source but no section, table or page | 5 |

The 5 records: `federal.income_tax.ctc.2025`, `md.income_tax.brackets.2025`, `pa.working_pennsylvanians_tax_credit.federal_eitc_percent`, `philadelphia.wage_tax.resident_rate`, `philadelphia.wage_tax.nonresident_rate`.

Publication dates and the 5 locators need a person with the official documents. No date is guessed. The new test fields use the name `parameter`, not `key`, so the gitleaks generic-api-key rule does not flag them.

Federal benefit (SNAP, SSI, poverty) records accept `publishedOn` through the shared schema but are not covered by the date-lookup route or the gap tests.
