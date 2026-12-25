# Source-gap findings (2026-12-25)

Task: fill publication dates and section locators only from a primary source with a verbatim quote. Otherwise leave `unknown`.

## Searched

- `Nash0984/benefit-and-tax-rules` (rules-jawn), shallow clone at df86f64, read only. Its rule records carry `citation`, `url`, `locator`, `quote`, `quote_sha256` and `retrieved_at` per legal basis. No record has a publication date field, so no date came from there. Its locator and quote for the Pennsylvania credit were used only as a lead.
- Primary sources fetched on 2026-12-25 through a web fetch tool: the Pennsylvania General Assembly text of Act 45 of 2025, congress.gov text of Public Law 119-21, the Philadelphia Department of Revenue wage tax page, the IRS Child Tax Credit page.
- Not searched: jawnarch, JAWNmono1, qc_platform, the Roundtable site.

## Filled (6 records: 6 locators, 2 publication dates)

| Record | Locator added | Verbatim quote | Source | Date set |
| --- | --- | --- | --- | --- |
| `pa.working_pennsylvanians_tax_credit.federal_eitc_percent` | Act of Nov. 12, 2025, P.L. 156, No. 45, Fiscal Code Article XVI-W.2, Section 1603-W.2(c) | "The tax credit shall be equal to 10% of the Federal earned income tax credit received by the taxpayer for the same taxable year." | https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/2025/0/0045..HTM | `publishedOn` 2025-11-12, the enactment date in the Act's title |
| `federal.income_tax.ctc.2025` | Public Law 119-21 section 70104(a)(2), amending 26 U.S.C. § 24(h)(2), perChild only | "in paragraph (2), by striking \u201c$2,000\u201d and inserting \u201c$2,200\u201d" and "July 4, 2025" in the law's header | https://www.congress.gov/bill/119th-congress/house-bill/1/text | `publishedOn` 2025-07-04, the enactment date |
| `philadelphia.wage_tax.resident_rate`, `nonresident_rate`, 2 rows each | Wage Tax (employers) page, "How much is it?" rate table, row July 1, 2024 or July 1, 2025 | "\| July 1, 2025 \| 3.74% \| 3.43% \|" and "\| July 1, 2024 \| 3.75% \| 3.44% \|" | https://www.phila.gov/services/payments-assistance-taxes/taxes/business-taxes/business-taxes-by-type/wage-tax-employers/ | none, page shows 2016-08-25 as first publication, not the rate schedule date |

The two dates are enactment dates of statutes, which the statute text states. They are not the date a web page was posted. Values in the data match each quote (10%, $2,200, 3.75/3.44 and 3.74/3.43).

The CTC quote covers the $2,200 amount. The refundable $1,700 cap and the phase-out thresholds in the same record keep their existing citation and are not covered by this quote.

## Federal Revenue Procedures: checked, not filled

Official PDFs at irs.gov/pub/irs-drop were fetched for Rev. Proc. 2023-34, 2024-40 and 2025-32. Each states an "as in effect on" date in section 1, not a publication date:

- Rev. Proc. 2023-34: "inflation-adjusted items for 2024 ... as in effect on November 9, 2023".
- Rev. Proc. 2024-40: "inflation-adjusted items for 2025 ... as in effect on October 22, 2024".
- Rev. Proc. 2025-32: "inflation-adjusted items for 2026 ... as in effect on October 9, 2025".

The fetch tool also returned a `publish_date` for each PDF (2023-11-14, 2024-10-22, 2025-10-17). That is web metadata, not a date in the document, so it is not used. The Internal Revenue Bulletin issue date is the official publication date and was not fetched. These records stay `unknown`.

## Still unknown

- `md.income_tax.brackets.2025`: the Maryland Comptroller page returned "Loading..." to the fetch tool, and rules-jawn carries the same citation with no locator. Left in the gap list.
- Publication dates of the other 41 records: no source gave one with a quote.

## Not done

The quotes are in this note, not in `sourceEvidence`. That field needs a SHA-256 of the fetched document, and the fetch tool returns text, not bytes. `reviewStatus` is unchanged. A person should still compare each quote with the page.
