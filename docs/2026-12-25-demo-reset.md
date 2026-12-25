# Demo reset

Every visitor shares one demo tenant (`demo-practice-site`). Anything a visitor types must not reach the next visitor.

Choice: restore on wake and after 6 hours awake. No new cost, no scheduler.
- At server start in demo mode, `resetDemoData` runs. A sleeping free Render site restarts on each wake, so each wake starts clean.
- The first demo sign-in after 6 hours awake runs it again, before the practice households are seeded.
- Not chosen: a timer or cron. The free plan has no cron, and a sleeping site cannot run one.

What it removes, in the demo tenant only: returns, intakes, consents, signatures, Form 8879 records, documents, carryforward lookups, state returns, transmissions, ERO attestations. It then re-seeds the 5 practice households. A return that a post-filing case points at stays, because that table is append-only.

What stays: users, practice certifications, sites, passkeys, every audit table. The runtime login cannot delete from audit tables.

Guards: it throws unless `VITA_DEMO_MODE` is exactly `on` with no IRS endpoint or EFIN set. Every statement carries the demo tenant id. Tests: `demoMode.test.ts` (timing, order, failure), `demoSignIn.postgres.test.ts` (another tenant's rows and audit rows survive, a visitor edit is undone).

A visitor mid-session when the 6 hour sign-in reset fires loses their data. Their session keeps working, since users stay.
