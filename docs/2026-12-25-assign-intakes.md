# Assign intakes screen

Before this, no screen and no API could give an intake to a preparer. Practice households were assigned in the seed, and a real intake had no preparer, so a preparer's queue stayed empty.

## What was added

- `GET /api/intake/volunteers` (site coordinator, admin): active preparers of this site, each with `qualified`, true when the preparer holds an active, verified certification (`volunteerQualifiesForDuty`, the same rule the volunteer assignment code uses).
- `POST /api/intake/:id/assign` with `{ "volunteerUserId": "<id>" }` or `{ "volunteerUserId": null }` (site coordinator, admin). Refusals: 400 without the field, 404 for an unknown intake, 409 `RETURN_STARTED` once a return exists for the intake (the preparer who started it keeps it), 422 `VOLUNTEER_NOT_ELIGIBLE` for a user who is not an active, currently certified preparer of this site. Each call is audited as `VITA_INTAKE_ASSIGN`.
- `GET /api/intake/queue` rows carry `assignedVolunteerId`.
- Page `/assign` (coordinator, admin; link on the Prepare returns page): each household with its preparer, a list of preparers (one with a lapsed certification is listed and disabled), Assign and Take back buttons. A household with a started return shows "Return started".

## Tests

`demoSignIn.postgres.test.ts` (real PostgreSQL, demo personas): list, role limits (preparer, reviewer, taxpayer get 403), unassign and assign, the preparer's queue follows, audit rows, wrong role of target 422, unknown user 422, unknown intake 404, missing field 400, an expired certification makes the preparer unqualified and unassignable. `assignIntakes.dom.test.ts` (page), the contract parity test (two new paths), and an axe entry for `/assign`.

The 409 once a return exists is tested too: the preparer starts a return through the API, then both assigning and taking back answer 409 `RETURN_STARTED` and the assignment is unchanged.
