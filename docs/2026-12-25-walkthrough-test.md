# The walkthrough as a test

Two defects (the "reviewed" status read the wrong field, and a missing demo spouse fix) reached main because nothing ran the whole path. Both were found by driving the demo in a browser by hand.

`demoSignIn.postgres.test.ts` now walks the path as HTTP calls against the real app and a real PostgreSQL, in the existing `test` check. About 5 seconds for both households, no waits.

For each of a single household (Pat, PA) and a joint household (Jordan and Alex, OH):
1. Demo sign-in for the coordinator, preparer, reviewer, taxpayer and spouse.
2. The coordinator takes the intake back and assigns it to the preparer.
3. The preparer starts the return from the queue row with the same functions the workbench uses (`formFromSources`, `toForm1040Data`), calculates, saves the PA-40 record (PA household), links `demo.spouse` (joint), and attests.
4. The reviewer sees the return as "prepared", reads the return and the intake, passes the 18-item review, sees "reviewed" (the status the queue page needs for its Queue for e-file button), and records the advice.
5. The taxpayer consents, signs, and signs Form 8879. On the joint return the spouse sees their own part (`signerRole: spouse`) and signs both.
6. The coordinator, as ERO, attests with a PIN: the ceremony is complete.
7. Queue for e-file answers 422 `IRS_TRANSMISSION_OFF`, no transmission row exists, and the return still reads "reviewed".

Checked: with the old status bug put back, the walkthrough tests fail (and the dedicated status test).

Not covered (a browser is needed): what the screens show, links and buttons. Those have page tests and an axe test each. The Form 8879 PIN key in the test is a synthetic value.
