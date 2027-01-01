# Open items for the owner

Bottom line: the app cannot file returns yet. What waits on the owner comes first, then what waits on the IRS and the two revenue agencies. Nothing below is guessed in code.

Checked against the code on 2027-01-01. Items resolved between Dec 25 and Dec 27, 2026 are gone from this list. Git history keeps them, and `docs/2026-12-25-source-conflict-register.md` keeps the citation record.

## Decisions and steps for the owner

1. **Citations not yet approved.** 9 entries in `app/server/vita/rules/citations.ts` are approved (conflicts C1 to C4). `pa-26` and the federal entries `us-01`, `us-02`, `us-03`, `us-05`, `us-07`, `us-08` and `us-14` stay `unapproved_reference_candidate`, so screens show them as not approved.
2. **Form 8879 and the e-file queue.** The queue (`app/server/filing/eFileQueueService.ts`) checks `signature_records` and `ero_attestations`. It does not read the Form 8879 ceremony tables. Making the ceremony the gate changes the filing flow, so it waits for a decision.
3. **Keys per deployment.** `VITA_PIN_KEY_ID`, `VITA_PIN_KEY`, `VITA_SSN_INDEX_KEY_ID` and `VITA_SSN_INDEX_KEY` (README). Backups should cover the carryforward and ceremony tables.
4. **Before real taxpayer data.** `VITA_LIVE_DATA=approved` stays unset until the owner approves the deployment. Real filing also needs an EFIN, an IRS software ID, an IRS connection and a security review (Publications 1075 and 4557).
5. **Search engines.** The site stays out of search results until `ALLOW_SEARCH_ENGINES=yes` (README). Set it once the app can file returns.
6. **Railway "Wait for CI".** Off on the `vita-demo` service, so a merge deploys before main's checks finish (`docs/2026-12-26-railway-demo-settings.md`). Only the dashboard can turn it on.
7. **Render and Neon.** `render.yaml` and the Render copy stay until the owner decides. Two unused Neon projects are the owner's to delete.
8. **Manual accessibility test.** Screen reader and keyboard steps in `docs/2026-12-25-accessibility-checks.md`. The Accessibility page's WCAG 2.1 AA claim stays until a person has run them.
9. **Major dependency updates.** TypeScript 7, Vite 8 with `@vitejs/plugin-react` 6, and `@simplewebauthn` 14 (`docs/2026-12-25-dependabot-review.md`).
10. **Fix to port to the source app.** This repository sends a closed field list for returns (`toReturnSummary`, `toReturnDetail`). The source app `jawnarch/artifacts/jawn-vita-efile-diy` still sends the whole return row (`server/filing/returns.routes.ts`, jawnarch commit 4c00ce6).
11. **Unconfirmed assumption.** Written training tracks in place of videos.

## Waiting on the IRS and revenue agencies (read 2027-01-01)

| Item | Status | Where it shows in the app |
| --- | --- | --- |
| Schedule 3-A (2026) | IRS draft of 6/24/26 | `app/shared/taxYears.ts`, `app/shared/refundedCreditRule.ts` |
| Form 1040 instructions (2026) | IRS draft of Nov 24, 2026 | Same |
| Publication 501 (2026) | Not out. The posted file is for 2025 | The filing requirement help answer covers 2025 only |
| 2026 e-file schema and opening day | Schema 5.1 posted Dec 29, 2026. Production date "TBD" | `eFileIsOpenFor(2026)` is false |
| IRS TY2025 schemas for the 2 skipped tests | Only through an IRS e-Services account. CI has an optional `mef-xsd` job | README, "IRS schema tests" |
| 2026 PA-40 booklet and Schedule SP | Not on pa.gov | The Pennsylvania page says so |
| 2026 Maryland resident booklet | Not out. The 2026 estimated tax worksheet says $3,350 and $6,700. The 2026 withholding guide uses $3,400 in its formula | 2026 Maryland tax is not figured |

`docs/2026-12-26-what-2026-returns-need.md` has the source address for each.

## Court cases on 2026 returns

The dated status is in `app/shared/refundedCreditRule.ts`. The volunteer page warns that the note may be out of date from the day after `recheckOn`.
