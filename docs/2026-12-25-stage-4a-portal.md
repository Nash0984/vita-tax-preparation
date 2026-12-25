# Stage 4a: portal pages from JAWNmono1 (2026-12-25)

Assumptions the owner has not confirmed: target tax year TY2025, jurisdictions federal plus Maryland plus Pennsylvania, written training tracks in place of videos.

Source read: `jawnmono1` commit c078b30, `portal/pages/vita` and `portal/components/vita`. Branch is stacked on stage 3 (pull request 4).

## Result

| Check | Stage 3 | Now |
| --- | --- | --- |
| `pnpm run typecheck` | exit 0 | exit 0 |
| `pnpm run build` | exit 0 | exit 0 |
| `pnpm run test` | exit 0 | exit 0 |
| app vitest | 803 pass, 2 skipped, 60 files | 928 pass, 2 skipped, 70 files |

## The six stub pages are now real

| Page | Server contract (new) | What it does |
| --- | --- | --- |
| Tax estimate (`/calculator`) | `POST /api/vita/estimate`, `GET /api/vita/maryland-counties` | Whole-dollar federal estimate from the local calculation service, with field errors and unapproved citations. Not saved. |
| EITC reference (`/eitc-reference`) | `GET /api/vita/eitc-atlas`, `POST /api/vita/eitc` | The published federal parameters by number of children, Maryland and Pennsylvania values when published, and a scenario tool. |
| E-file status (`/efile`) | `GET /api/vita/mef-status` | Counts and list by step, IRS availability banner, and a statement that IRS transmission is off. Read-only. Actions stay in Quality review. |
| Volunteer onboarding (`/onboarding`) | none (uses `GET /api/admin/site/operations`) | Written training tracks for three roles and a readiness table (certification, verification, expiry, assignment). |
| Ask a question (`/chat`) | none (uses public `GET /api/vita/search`) | Shows approved answers with their IRS source. Writes nothing of its own. |
| Counselor assistant (`/counselor`) | none | Situation picker: what to ask, what to read, when to stop. States no tax rule. |

The Knowledge base page already existed. The review queue already existed (see finding 2).

## Findings

1. **`GET /api/returns` sent the Form 1040 data and the signed XML to the browser.** The route returned raw rows, including those fields, to every user allowed to list returns (a taxpayer's own, or the tenant's for staff). This is excessive data exposure to authorized users, not disclosure across users. Authorization was not tested. It now returns a closed list of fields (`server/vita/tools/returnSummary.ts`). A contract test asserts no `form1040Data`, no `form1040Xml` and no SSN in the list.
2. **The review queue could not show its buttons.** The page reads `status` with values `prepared`, `reviewed`, `signed`. The server sent `efileStatus` with `draft`, `ready`, `queued`... The list now carries both `status` (plain step) and `efileStatus`. `ready` shows as `reviewed`; the queue still rechecks consent, signature, attestation and review before it sends.
3. **The estimate engine does not apply the earned-income limit to the refundable child tax credit** (IRC 24(d), 15% of earned income over a threshold). At low wages it can overstate the credit. Example: head of household, 1 child, $10,000 wages shows $1,700; the limit would give less. The value is not a published policy parameter, so it is not patched with a constant. The estimate shows a warning whenever a refundable part is present. Owner decision: add the parameter with its source and fix the engine. Listed in `docs/2026-12-25-open-items.md`.
4. **The `sr-only` class used by existing admin tables is not defined.** New pages use `visually-hidden`, which exists. The existing tables still show their captions on screen.
5. **Only 4 approved answers exist** in `shared/helpQuestions.ts`. The question page and the counselor search are honest about that and say when nothing matches. The list needs content from a person who can approve answers.

## Not ported from JAWNmono1, and why

- **Z3 credit optimizer and AI-written answers.** They need the JAWN engine and a model, and an AI answer without an approved source cannot be checked. The pages here show approved sources only.
- **State EITC rate table (NCSL and ITEP).** Third-party figures with no approved source in this repository. The reference shows Maryland and Pennsylvania only from `@workspace/policy-parameters`.
- **Static chat responses.** Pre-written answers with no source check.
- **`GuidedTaxIntake` and the returning-client carryforward.** Planned as 4b. Carryforward needs a stored SSN blind index on intake sessions (a migration) and a key provider, and the guided interview needs this system's intake contract. They are not started in this pull request.

## Safety rules the new code follows

- Estimate, EITC and e-file status routes read and write nothing and log no request body.
- The estimate rejects any unknown field, so a posted SSN is refused, not stored or echoed.
- A year with no approved rules returns 422 and a plain message. It never falls back to an older year.
- Every displayed citation says "Not yet checked" until a person approves it.
