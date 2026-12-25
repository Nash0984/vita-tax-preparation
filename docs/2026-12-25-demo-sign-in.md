# Demo-only sign-in

A demo needs staff and taxpayer views without passkeys or real invitations. `app/server/identity/demoMode.ts` adds two routes under `/api/auth/demo`.

| Route | Effect |
|---|---|
| `GET /status` | Lists the personas. 404 when the switch is off. |
| `POST /sign-in` | Body `{persona}`. Creates the persona on first use in tenant `demo-practice-site`, audits `VITA_DEMO_SIGN_IN`, starts a session. 404 when the switch is off. |

Personas: `demo.taxpayer`, `demo.spouse`, `demo.preparer`, `demo.reviewer`, `demo.coordinator`. No administrator persona exists. Each account has a random password nobody sees, so the normal login form cannot reach it.

## The switch

- On only when `VITA_DEMO_MODE` equals `on` exactly.
- Off, with a startup refusal, when `jawn_vita_efile_diy_mef_endpoint` or `jawn_vita_efile_diy_mef_efin` holds a value. `server/index.ts` exits at boot with a message naming the setting. A process cannot hold demo sign-in and a path to the IRS together.
- Demo sign-in sets `mfaVerified` on the session. That replaces the passkey step, and only while the switch is on.

Tests: `tests/identity/demoMode.test.ts` covers every off value, both filing settings, blank settings, the startup check, 404 on both routes when off, each persona signing in, and bad personas answering 400.

Not done: a PostgreSQL round trip for first-use account creation, and demo data (practice households), which is the next PR.

## Practice certification for staff personas

The quality review needs the reviewer to hold an active certification (`volunteer_certifications`). The demo personas had none, so the demo reviewer got 403 `CERTIFICATION_REQUIRED` on the first review. Found by walking the demo in a browser.

Each demo sign-in now adds a made-up practice certification when a staff persona has no active one: preparer `basic`, reviewer and coordinator `advanced`, valid 365 days, number `PRACTICE-<persona>-<time>`. The demo coordinator verifies them (the table needs a verifier) and verifies their own. The demo taxpayer and demo spouse get none. These are not IRS certifications and exist only in the demo tenant.

## Demo spouse

`demo.spouse` is a second taxpayer account with no households of its own. A joint return needs both spouses to sign (Pub 5838 5-5), and the second signature needs a second account. On the prepare screen, the preparer links `demo.spouse` to the joint practice household (Jordan Practice-Family). The spouse then sees that return on the dashboard and signs it.
