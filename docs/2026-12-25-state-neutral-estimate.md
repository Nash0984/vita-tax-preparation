# State-neutral federal estimate (2026-12-25)

The federal estimate (`POST /api/vita/estimate`, page `/calculator`) no longer needs a state or a county.

## Why it could change

The estimate only ever returned federal figures. The old path ran the Maryland calculation to get them and threw the Maryland part away, so the county was a requirement with no effect on the answer.

## What changed

- `vitaTaxRulesEngine.calculateFederalOnly` computes the federal tax with the same input checks as `calculateTax` (published year, finite non-negative cents, dependents include every qualifying child), and reads no state input. The shared checks moved into one private method.
- `policyEngineTaxCalculationService.calculateFederalTax` wraps it. `calculateTax` is unchanged in behaviour and shares the input mapping.
- `marylandCounty` on the request is optional. If sent, it must still be a known county, and it does not change the figures. The household input uses jurisdiction `US`.
- The page has no county field. A note says the estimate is federal only, that a Pennsylvania estimate is on its own page, and that other states are not available yet.
- The Maryland calculation, the county tables and `GET /api/vita/maryland-counties` are unchanged.

## Tests

Four household rows (single, head of household with a child, married with two children, self-employment) give the same federal figures from the federal-only path as from the Maryland path for two counties. The route returns identical `federal` objects with and without a county. A negative wage, an unpublished year, qualifying widow(er) and more qualifying children than dependents are refused.

## Known limit, not changed here

A household with interest or dividend income is refused for manual review by the EITC rule: the service does not pass an investment income figure to the engine, and the engine fails closed when other income is present and investment income is not stated. That was already so for the Maryland path. A later change should pass interest, dividends and capital gains as investment income, from the Pub 596 definition.

## Next

A state chosen by the taxpayer, with a county only where the jurisdiction needs one: Pennsylvania has its estimate. Other states need parameters from official sources before any figure is shown.
