# Maryland is not the example or default in public tools (stage 5, item 5)

Maryland code is unchanged. Only wording and examples in public tools changed.

## Changed

- Estimate page: the county field starts empty. A note under it says the state part supports Maryland counties only for now and that Pennsylvania and other states are not available in this estimate yet. Test: `vitaTools.dom.test.ts`, "starts with no state or county chosen".
- Taxpayer dashboard download text: "federal return and any state return that was prepared", in place of "Maryland return".
- `app/README.md` feature list: Maryland is the one state wired into the filing flow, and the PA-40 generator exists but is not wired.

## Not changed, still Maryland-only because the code is

These need engine or schema work, not wording. They are listed in `docs/2026-12-25-handoff-stage-5.md` (table "Where Maryland is the only jurisdiction") and stay as written.

- The tax engine, the county requirement on `POST /api/vita/estimate`, `GET /api/vita/maryland-counties`.
- The filing flow (federal plus Form 502), table `maryland_tax_returns`, Form 502 output, `returnType` of `federal` or `maryland`.
- Test samples that use `baltimore_city` or `allegany`. They exercise the one supported state and are not shown to users.

## Open

A federal estimate without a county, and a state chosen by the taxpayer, is item 2 of "What is missing" in the handoff. It needs an owner decision on scope.
