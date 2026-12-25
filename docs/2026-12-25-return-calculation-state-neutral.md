# Stored return calculation without Maryland

`POST /api/returns/:id/calculate` always ran the Maryland engine. A household with no Maryland county failed with a 500, so a Pennsylvania, Ohio or Virginia household could not be calculated or e-filed through the return pipeline. The estimate tool was fixed the same way in the state-neutral estimate PR.

## Rule now

| Household | Calculation | `calculation.stateSupport` |
|---|---|---|
| A Maryland county is named (`address.county` or `marylandCounty`) | Federal and Maryland, as before | `maryland` |
| No county, address state is not Maryland | Federal tax only | `federal_only` |
| No county, address state is Maryland | Refused, 422 `MARYLAND_COUNTY_REQUIRED` | none |

The calculation also counts `income.otherIncome` (cents) beside interest and dividends, so pension or other taxable income a preparer enters reaches the figures. Before, the route read only wages, interest and dividends.

A state that is not Maryland gets no state tax from this route. The federal figures are stored the same way (cents). `refundAmount` is the federal refund (the negative of `totalFederalTax` when it is below zero).

## Not changed

- `eFileQueueService` and `returnDocumentData` still pass `jurisdictionCode: 'MD'` to the Form 1040 generators. Neither generator reads it, so the XML is the same for any state. The label stays until a generator needs a real value.
- State returns for other states are separate records (Pennsylvania has one). Only Pennsylvania has a state generator today.
