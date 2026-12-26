# Stored PA-40 record screen

The server stores a Pennsylvania PA-40 draft for a federal return (`POST /api/pa-returns`, `GET /api/pa-returns?federalReturnId=`, `PUT /api/pa-returns/:id`, PR 50 and earlier). No screen opened or saved it. The estimate page computed a figure and saved nothing.

## What changed

- `/pa-return/:returnId` (staff) is the Pennsylvania estimate form in a stored mode. It loads the record saved on the return, fills the form from it and shows the saved result. "Save to the return" updates the record (PUT) or creates it (POST) when none exists. The server computes the result again from the saved input and stores both. "Estimate Pennsylvania tax" still estimates without saving.
- The preparer workbench shows a "Pennsylvania" card with a link to that page when the return's address state is PA.
- `app/source/lib/paForm.ts` holds the form text, the conversion to the request body and back (`paFormFromInput`), so the estimate page and the stored page share one mapping.
- A year without approved parameters answers 422 `MANUAL_REVIEW_REQUIRED`, and the page shows that message. Nothing is saved then.
- `/pa-estimate` is unchanged: no return, no save button.

## Tests

`paForm.test.ts` (round trip, zeros stay zeros, odd input), `paEstimate.dom.test.ts` (load, PUT, POST, refusal, estimate-only mode unchanged), `prepare.dom.test.ts` (link only for a PA household), axe entry for `/pa-return/ret-1`.

Not done: a per-spouse split of the PA income classes, and the PA-40 XML download from this page.
