# Stored PA-40 record screen

The server stores a Pennsylvania PA-40 draft for a federal return (`POST /api/pa-returns`, `GET /api/pa-returns?federalReturnId=`, `PUT /api/pa-returns/:id`, PR 50 and earlier). No screen opened or saved it. The estimate page computed a figure and saved nothing.

## What changed

- `/pa-return/:returnId` (staff) is the Pennsylvania estimate form in a stored mode. It loads the record saved on the return, fills the form from it and shows the saved result. "Save to the return" updates the record (PUT) or creates it (POST) when none exists. The server computes the result again from the saved input and stores both. "Estimate Pennsylvania tax" still estimates without saving.
- The preparer workbench shows a "Pennsylvania" card with a link to that page when the return's address state is PA.
- `app/source/lib/paForm.ts` holds the form text, the conversion to the request body and back (`paFormFromInput`), so the estimate page and the stored page share one mapping.
- A year without approved parameters answers 422 `MANUAL_REVIEW_REQUIRED`, and the page shows that message. Nothing is saved then.
- `/pa-estimate` is unchanged: no return, no save button.

## Tests

`paForm.test.ts` (round trip, zeros stay zeros, odd input), `paEstimate.dom.test.ts` (load, PUT, POST, XML download, XML error alert, 2026 disabled state, refusal, estimate-only mode unchanged), `apiContract.test.ts` (`GET /api/pa-returns/:id/xml` XSD validity, whole-dollar units, Philadelphia wages, incomplete filer, 2026 refusal, role and tenant guards), `prepare.dom.test.ts` (link only for a PA household), axe entry for `/pa-return/ret-1`.

## PA-40 draft XML download

- `GET /api/pa-returns/:id/xml` (staff, audited as `VITA_PA_RETURN_XML_EXPORT`) builds a PA-40 draft XML using the stored whole-dollar PA inputs (never the federal return's cents) and validates it against `app/integrations/state/schema/xsd/pa-efile-pa40.xsd` with `xmllint-wasm`.
- It refuses with 422 `PA_XML_NOT_OPEN_FOR_TAX_YEAR` while `eFileIsOpenFor(taxYear)` is `false` (2026 PA forms are not released yet), 422 `PA_XML_INCOMPLETE` when the parent federal return lacks filer name, SSN, or address, and 422 `PA_XML_INVALID` if schema validation fails.
- On `/pa-return/:returnId`, **Download PA-40 draft XML** appears once a PA record is saved. For 2026 it stays disabled with a plain-language note until Pennsylvania releases its 2026 forms.

Per-spouse income loss classes on PA-40 lines 4, 5, and 6 landed in PR #78. Still waiting on official sources: 2026 PA-40 forms/XML and per-spouse Schedules A, B, and T.
