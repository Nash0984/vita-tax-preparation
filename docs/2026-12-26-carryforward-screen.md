# Staff returning-client carryforward screen (2026-12-26)

Adds the `/carryforward` page for the existing `/api/carryforward` endpoints (open item #9 in `docs/2026-12-25-open-items.md` and `docs/2026-12-25-carryforward-threat-model.md`).

## What was built

- `app/source/pages/CarryforwardLookup.tsx`: two accessible forms:
  1. **Look up a returning client** (`POST /api/carryforward/lookup`): searches tax year N - 1 at this site, clears the SSN field immediately after submitting, and keeps the two-step read flow (`Load prior-year summary` calls `GET /api/carryforward/prior/:sessionId`).
  2. **Index an intake session for next year** (`PUT /api/carryforward/sessions/:id/ssn-index`): indexes a session from `/api/intake/queue` and clears the SSN field immediately after submitting.
- Route `/carryforward` in `app/source/App.tsx` and navigation link `Returning clients` in `app/source/components/Layout.tsx` are limited to `vita_preparer`, `vita_site_coordinator`, and `admin` (matching `CARRYFORWARD_ROLES` in `carryforward.service.ts`). `taxpayer` and `vita_quality_reviewer` are denied.

## Security and accessibility controls

- SSN inputs set `autoComplete="off"`, `autoCorrect="off"`, `autoCapitalize="none"`, `spellCheck={false}`, and `inputMode="numeric"`, and clear React state in `finally`.
- SSNs are never placed in URLs, query parameters, logs, or browser storage.
- Errors (422 invalid SSN or demo real-SSN refusal, 429 rate limit, 503 missing keys) stay visible in persistent danger alerts.
- Results and summaries announce via `role="status"` and semantic table markup (`<caption>`, `<th scope="col">`, `<th scope="row">`).

## Tests

- `app/tests/frontend/carryforward.dom.test.ts`: match + two-step prior read, no-match, SSN clearing, indexing, 422/429/503 error alerts, and role denial for `vita_quality_reviewer` and `taxpayer`.
- `app/tests/frontend/accessibility.dom.test.ts`: `/carryforward` covered under WCAG 2.2 AA axe-core checks.
