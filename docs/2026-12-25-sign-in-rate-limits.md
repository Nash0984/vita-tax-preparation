# Sign-in rate limits

Update 2027-01-01: the practice sign-in was removed in #146, so its limit is gone too.

Finding: before this change, password sign-in (`POST /api/auth/login`) had no limit and no lockout, and the practice sign-in had none. Only help search was limited. A public demo address makes both reachable by anyone.

Now, per client address:
- `POST /api/auth/login`: 10 failed attempts in 15 minutes, then 429 `RATE_LIMITED`. Successful sign-ins and the first step of a staff sign-in (401 MFA_REQUIRED) do not count.

Client address behind Render: the app sets `trust proxy` to 1, so `req.ip` is the address the one proxy hop appended to `X-Forwarded-For`. A client that sends its own `X-Forwarded-For` only adds values at the front, which are ignored. The test sends a different made-up leading value on each attempt and still hits the limit.

Limits of this design:
- The counters live in memory. A restart (every wake on the free plan) clears them, and two instances would count apart.
- Visitors behind one shared address (an office) share a limit.
- If Cloudflare or another proxy is put in front of Render, there are two hops. Then `trust proxy` must become 2, or every visitor shares the proxy's address. Not set up today.
- There is no per-account lockout. The limit is per address.

Tests: `app/tests/identity/authRateLimit.test.ts`.
