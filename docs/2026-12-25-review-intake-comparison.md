# Intake comparison on the review page

Pub 5838 5-3 has the quality reviewer check names, filing status, dependents and income against what the taxpayer gave. The review page showed only the return, so the reviewer had no screen for the taxpayer's side.

The review page now has a card "What the taxpayer reported at intake", read from `GET /api/intake/:id` (the intake record a return starts from, readable by staff roles). It lines up the taxpayer name, filing status, number of dependents and wages, interest and other income at intake against the return, with "Same" or "Differs". The return stores cents and the intake dollars, and the comparison allows half a cent of rounding. A value the intake lacks reads "Not given" and is "Not compared".

Limits:
- Form 13614-C itself is on paper and is not stored. Checklist items 3 to 5 stay a check against the paper form. The card says so.
- Only the facts the intake record holds are compared. The spouse and the individual dependents are not on the intake record, so only their count is compared.
- If the intake cannot be read, the card shows a warning and the rest of the page works.

Tests: `intakeCompare.test.ts`, `reviewReturn.dom.test.ts` (difference flagged, intake unreadable, no intake), and the review page axe entry now includes the card.
