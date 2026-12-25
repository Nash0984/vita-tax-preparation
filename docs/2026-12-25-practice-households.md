# Practice households

Demo sign-in seeds five made-up households as intake sessions in tenant `demo-practice-site`. `app/server/vita/demo/practiceHouseholds.ts` holds the data. Every sign-in runs the seed, and fixed ids with `ON CONFLICT DO NOTHING` make a repeat change nothing.

| Id | Name | State | Filing status | Dependents | Income |
|---|---|---|---|---|---|
| practice-single-wages | Pat Practice-Single | PA | single | 0 | wages 38000 |
| practice-family-two-children | Jordan Practice-Family | OH | married_joint | 2 | wages 52000, interest 120 |
| practice-parent-one-child | Casey Practice-Parent | VA | head_of_household | 1 | wages 31000 |
| practice-retiree-pension | Riley Practice-Retired | DE | single | 0 | interest 900, other 21000 |
| practice-border-commuter | Sam Practice-Commuter | MD | single | 0 | wages 44000, interest 40 |

Rules the tests enforce:

- Every last name starts with `Practice`, and no SSN, phone, email or street address appears.
- At least four states, Maryland in at most one, Pennsylvania present.
- Owner is `demo.taxpayer`, assigned volunteer is `demo.preparer`, tax year 2025.
- Each row's metadata carries `practice: true` and a one line scenario for the demo script.

`tests/integration/demoSignIn.postgres.test.ts` runs demo sign-in on a restricted PostgreSQL role: first-use account creation, seeding under row-level security, a repeat sign-in that changes nothing, the taxpayer listing their five intakes, and 404 once the switch is off.

Not done: returns built from these intakes. A preparer creates them through the normal screens, which keeps the demo flow honest.
