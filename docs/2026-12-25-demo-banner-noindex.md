# Practice banner, noindex and real-number refusal

The demo address is public, so three things apply in demo mode only (`VITA_DEMO_MODE=on`, no IRS setting). With the switch off, none has any effect.

- Banner: "Practice site. Do not enter real information." appears above the header on every page, from `/api/auth/demo/status`. It shows nothing when that answer is missing or not `enabled: true`.
- Noindex: every answer carries `X-Robots-Tag: noindex, nofollow`, and `/robots.txt` disallows everything.
- Real-number refusal: a POST, PUT or PATCH body with a 9-digit value in a field named like an SSN or ITIN (`ssn`, `itin`, `social...`, `taxpayerId`) is refused with 422 `DEMO_REAL_INFORMATION` unless it is in the practice range `900-70-xxxx`. The answer names the field and never echoes the value. Other 9-digit values (ZIP+4, EIN) are not checked, since the field name decides.

Limits: a real SSN typed into a free-text field (notes, a name box) is not caught. The check cannot tell a real number from an invented one outside the practice range, so it also refuses invented ones. The banner and the 422 message are the only guards against that.

Tests: `app/tests/identity/demoGuards.test.ts`, `app/tests/frontend/practiceBanner.dom.test.ts`.
