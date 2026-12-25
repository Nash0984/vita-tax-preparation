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

## Federal Revenue Procedures (9 dates, 1 locator corrected)

The official PDFs were downloaded from irs.gov/pub/irs-drop on 2026-12-25 and read as text. The publication date is the Internal Revenue Bulletin issue date, read from the IRB page for the issue that carries the procedure. The "as in effect on" date in section 1 of each procedure is a different date and is not used.

| Procedure | PDF SHA-256 | Quote, section 1 | IRB issue page, verbatim | `publishedOn` |
| --- | --- | --- | --- | --- |
| Rev. Proc. 2023-34 | 544ba41c7ba64f77da521e0d174a7b7394dc72b5c7c73d10adb19952d5aaae57 | "inflation-adjusted items for 2024 for various Code provisions as in effect on November 9, 2023" | https://www.irs.gov/irb/2023-48_IRB: "Internal Revenue Bulletin: 2023-48 November 27, 2023" | 2023-11-27 |
| Rev. Proc. 2024-40 | 4de9db6b6662b5c305a59100a027051628823b42fd5817ea4e383ad4c302af1f | "inflation-adjusted items for 2025 for various Code provisions as in effect on October 22, 2024" | https://www.irs.gov/irb/2024-45_IRB: "Internal Revenue Bulletin: 2024-45 November 4, 2024" | 2024-11-04 |
| Rev. Proc. 2025-32 | e9ada115fb43a4af5ea326ca91edd40ab0bf29b9be01d2c13d7b8fa96214635b | "inflation-adjusted items for 2026 for various Code provisions as in effect on October 9, 2025" | https://www.irs.gov/irb/2025-45_IRB: "Internal Revenue Bulletin: 2025-45 November 3, 2025" | 2025-11-03 |

Records filled: `brackets.2024`, `standard_deduction.2024` (2023-34); `eitc.2025`, `eitc_investment_income_limit.2025` (2024-40); `brackets.2026`, `standard_deduction.2025`, `standard_deduction.2026`, `eitc.2026`, `ctc.2026` (2025-32). Every dollar figure in the `brackets`, `eitc` and `amt` values was found as a "$" amount in the text of the procedure the record cites, and the three standard deduction rows and both investment income limits match the section text. The check is by presence in the document, not by table cell, so a person should still compare the tables.

Locators set: `brackets.2024` section 3.01, `standard_deduction.2024` section 3.15, `ctc.2025` Rev. Proc. 2025-32 section 2.03 (maximum $2,200) and Rev. Proc. 2024-40 section 2.05 (refundable $1,700). Corrected: `amt.2025` cited Rev. Proc. 2024-40 "section 3.11"; the AMT exemption amounts are section 2.11 of that procedure.

Not filled, because the citation names a second source with no date or the procedure chain is unconfirmed: `brackets.2025` (cites Rev. Proc. 2024-40 "as modified by Rev. Proc. 2025-32"; the modification of the brackets was not found in 2025-32 section 3), `eitc.2024` and `eitc_investment_income_limit.2024` (Pub 596), `ctc.2024` (Pub 17), `amt.2025` (also the Form 6251 instructions), and records that cite Pub 970, Pub 503 or the Schedule 8812 instructions.

## Still unknown

- `md.income_tax.brackets.2025`: the Maryland Comptroller page returned "Loading..." to the fetch tool, and rules-jawn carries the same citation with no locator. Left in the gap list.
- Publication dates of the other 32 records: no source gave one with a quote. Pennsylvania flat rate and Schedule SP, Maryland, California and DC records are among them.

## Not done

The quotes are in this note, not in `sourceEvidence`. That field needs a SHA-256 of the fetched document, and the fetch tool returns text, not bytes. `reviewStatus` is unchanged. A person should still compare each quote with the page.
