# Stored return calculation without Maryland

`POST /api/returns/:id/calculate` always ran the Maryland engine. A household with no Maryland county failed with a 500, so a Pennsylvania, Ohio or Virginia household could not be calculated or e-filed through the return pipeline. The estimate tool was fixed the same way in the state-neutral estimate PR.

## Rule now

The state on the address decides. A county name never selects Maryland by itself: Montgomery is a county in Maryland, Pennsylvania and Ohio.

| Address state | Maryland county fields | Calculation | `calculation.stateSupport` |
|---|---|---|---|
| MD (any letter case) | `address.county`, or the legacy `marylandCounty`, is set | Federal and Maryland | `maryland` |
| MD | neither is set | Refused, 422 `MARYLAND_COUNTY_REQUIRED` | none |
| blank | legacy `marylandCounty` is set | Federal and Maryland | `maryland` |
| blank | only `address.county`, or nothing | Federal tax only | `federal_only` |
| any other state | `address.county` is set or not | Federal tax only, the county is ignored | `federal_only` |
| any other state | legacy `marylandCounty` is set | Refused, 422 `STATE_COUNTY_CONFLICT` | none |

Tests cover Montgomery in MD, PA and OH, Philadelphia in PA, each blank state case, a lower case `md`, and that a Pennsylvania and an Ohio household with county Montgomery get the same federal figures as one with no county.

The same pattern was checked elsewhere. The estimate routes take a Maryland county only to validate it and never to select a state. `eFileQueueService` and `returnDocumentData` add Maryland output only when a Maryland return record exists, and pass `jurisdictionCode: 'MD'` as a label that neither Form 1040 generator reads. The preparer form shows and stores a county only when the state is MD.

The calculation also counts `income.otherIncome` (cents) beside interest and dividends, so pension or other taxable income a preparer enters reaches the figures. Before, the route read only wages, interest and dividends.

A state that is not Maryland gets no state tax from this route. The federal figures are stored the same way (cents). `refundAmount` is the federal refund (the negative of `totalFederalTax` when it is below zero).

## Not changed

- `eFileQueueService` and `returnDocumentData` still pass `jurisdictionCode: 'MD'` to the Form 1040 generators. Neither generator reads it, so the XML is the same for any state. The label stays until a generator needs a real value.
- State returns for other states are separate records (Pennsylvania has one). Only Pennsylvania has a state generator today.
