# Incorporating the VITA demo on AppliedPolicySystems.com and GrahamONeill.com

Actionable, file-level guide for linking the live `vita-tax-preparation` demo into both public websites (`Nash0984/apsllccode` and `Nash0984/graham-oneill-website`) without modifying security headers or weakening isolation boundaries.

Current live Railway URL (interim): `https://vita-demo-production.up.railway.app`
Recommended public subdomain: `https://vita.appliedpolicysystems.com`

---

## Architecture and security boundaries

Link out with a normal HTTPS `<a href>` to its own subdomain (`https://vita.appliedpolicysystems.com`). **Do not embed the app in an `<iframe>`.**

- `app/server/app.ts` sets `X-Frame-Options: DENY`, `Content-Security-Policy: ... frame-ancestors 'none'; object-src 'none'; base-uri 'self'`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- Session cookies are `HttpOnly; Secure; SameSite=Lax`, so third-party iframe contexts would break authentication and weaken clickjacking and IRS Pub 1075 boundaries.
- In demo mode (`VITA_DEMO_MODE=on`), `app/server/identity/demoGuards.ts` adds `X-Robots-Tag: noindex, nofollow`, serves `/robots.txt` with `Disallow: /`, and rejects SSN-shaped writes outside the `900-70-xxxx` practice range with HTTP `422` (`DEMO_REAL_INFORMATION`).
- Because both websites open the demo as a top-level navigation (`<a href>`), **neither website needs any Content Security Policy changes** (`artifacts/applied-policy-systems/src/config/securityHeaders.ts` or `artifacts/personal-portfolio/public/_headers`).

### Why a custom subdomain (`vita.appliedpolicysystems.com`) is required

Both websites enforce tests keeping default external tool links on `appliedpolicysystems.com` subdomains (matching `navigator.appliedpolicysystems.com`, `qc.appliedpolicysystems.com`, and `verify.appliedpolicysystems.com/apply`):

- `Nash0984/apsllccode`: `artifacts/applied-policy-systems/tests/functions/tool-links.test.ts` asserts `DEFAULT_TOOL_LINKS` does **not** match `/onrender\.com|vercel\.app|up\.railway\.app/`.
- `Nash0984/graham-oneill-website`: `artifacts/personal-portfolio/tests/tool-links.test.mjs` asserts `DEFAULT_TOOL_LINKS` does **not** match `/onrender\.com|vercel\.app/` (add `|up\.railway\.app` when updating that file).

**Interim option before DNS cutover:** keep the default value as `""` (renders "Not available right now") and set `TOOL_URL_VITA_TAX_PREPARATION` / `VITE_TOOL_URL_VITA_TAX_PREPARATION` to `https://vita-demo-production.up.railway.app` in Cloudflare Pages settings to test. Once DNS is cut over, switch defaults to `https://vita.appliedpolicysystems.com`.

---

## Step 1: Railway custom domain and Cloudflare DNS (owner steps)

1. In Railway (`vita-tax-preparation-demo` -> `production` -> `vita-demo`), add custom domain **`vita.appliedpolicysystems.com`**.
2. In Cloudflare DNS for `appliedpolicysystems.com`, add the CNAME record Railway displays with **DNS only (gray cloud, proxy OFF)**.
   - Why gray cloud: Railway terminates TLS directly, and orange-cloud proxying rewrites `X-Real-IP` to a Cloudflare edge IP, breaking per-visitor rate limiting in `railwayClientAddress()`.
3. Confirm WebAuthn variables on `vita-demo`:
   - `jawn_vita_efile_diy_webauthn_rp_id` is currently `${{RAILWAY_PUBLIC_DOMAIN}}`.
   - `jawn_vita_efile_diy_webauthn_origin` is currently `https://${{RAILWAY_PUBLIC_DOMAIN}}`.
   - Verify whether `RAILWAY_PUBLIC_DOMAIN` resolves to `vita.appliedpolicysystems.com` once attached, or set both explicitly to `vita.appliedpolicysystems.com` and `https://vita.appliedpolicysystems.com`.
4. Verify after DNS propagates:
   - `GET https://vita.appliedpolicysystems.com/api/health/ready` returns `200` `{"status":"ok"}`.
   - `GET https://vita.appliedpolicysystems.com/robots.txt` returns `User-agent: *\nDisallow: /`.
   - Rate-limit anti-spoofing (Check 5 in `docs/2026-12-26-railway-demo-settings.md`): `POST /api/auth/demo/sign-in` (`{"persona":"none"}`) returns the same `RateLimit-Policy` partition key (`pk`) with spoofed `X-Forwarded-For` and `X-Real-IP`.
5. **Sleep/wake expectation for visitors:** the demo sleeps after 5–10 idle minutes, resets practice data on every wake and at the first sign-in after 6 hours awake, and the first request after sleep can take a moment (or need one reload if Railway serves a cold-start `502`). Include this note inside each site's `<details className="tools-tip">` disclosure.

---

## Step 2: AppliedPolicySystems.com (`Nash0984/apsllccode`)

`AppliedPolicySystems.com` reads external tool URLs **at runtime** from Cloudflare Pages Functions (`GET /api/tool-links`, cached 60 seconds). You can turn any link off with `"off"` or `""` without rebuilding.

Do **not** add this tool to `artifacts/applied-policy-systems/src/content/home-tools.ts`: that file lists only the four browser-only tools.

### 2.1 `artifacts/applied-policy-systems/server/env.ts`

Add the optional binding inside `export interface Env`:

```ts
  /** Address of the VITA tax preparation demo. "off" or empty hides the link. */
  TOOL_URL_VITA_TAX_PREPARATION?: string;
```

### 2.2 `artifacts/applied-policy-systems/server/toolLinks.ts`

Add `"vitaTaxPreparation"` to `TOOL_LINK_IDS`, `TOOL_LINK_SETTINGS`, and `DEFAULT_TOOL_LINKS`:

```ts
export const TOOL_LINK_IDS = [
  "policyNavigator",
  "taxRoundtable",
  "qcPlatform",
  "partnerReporting",
  "programCases",
  "vitaTaxPreparation",
] as const;

export const TOOL_LINK_SETTINGS: Record<
  ToolLinkId,
  | "TOOL_URL_POLICY_NAVIGATOR"
  | "TOOL_URL_TAX_ROUNDTABLE"
  | "TOOL_URL_QC_PLATFORM"
  | "TOOL_URL_PARTNER_REPORTING"
  | "TOOL_URL_PROGRAM_CASES"
  | "TOOL_URL_VITA_TAX_PREPARATION"
> = {
  policyNavigator: "TOOL_URL_POLICY_NAVIGATOR",
  taxRoundtable: "TOOL_URL_TAX_ROUNDTABLE",
  qcPlatform: "TOOL_URL_QC_PLATFORM",
  partnerReporting: "TOOL_URL_PARTNER_REPORTING",
  programCases: "TOOL_URL_PROGRAM_CASES",
  vitaTaxPreparation: "TOOL_URL_VITA_TAX_PREPARATION",
};

export const DEFAULT_TOOL_LINKS: ToolLinks = {
  policyNavigator: "https://navigator.appliedpolicysystems.com",
  taxRoundtable: "https://tax-roundtable.cloud.run",
  qcPlatform: "https://qc.appliedpolicysystems.com",
  partnerReporting: "https://verify.appliedpolicysystems.com/apply",
  programCases: "",
  vitaTaxPreparation: "https://vita.appliedpolicysystems.com",
};
```

*(Before DNS cutover, leave `vitaTaxPreparation: ""` and set `TOOL_URL_VITA_TAX_PREPARATION` in Cloudflare Pages settings.)*

### 2.3 `artifacts/applied-policy-systems/src/pages/Tools.tsx`

Add this row to `TOOLS` (written in APS company voice to satisfy `tests/copy-voice.test.ts` — no `"I"`, no `"building working software"`, no `"state"`, and update the `where: OWN_SITE,` assertion count in `tests/copy-voice.test.ts` from `4` to `5`; also add the row to `OTHER_TOOLS` in `tax-credits-and-benefits-screening.tsx` and document the practice site in `Privacy.tsx`):

```tsx
  {
    id: 'tool-vita-tax-preparation',
    name: 'VITA Tax Preparation Practice Site',
    linkId: 'vitaTaxPreparation',
    external: true,
    action: 'Open the practice site',
    testId: 'link-tool-vita-tax-preparation-run',
    answers: 'One practice site for volunteer tax preparation, from intake and Form 1040 calculations through quality review, Form 8879 practice signing, returning-client lookup, and Pennsylvania PA-40 drafts. Supports 2025 and 2026 rules; 2026 stays marked as draft where IRS or Pennsylvania forms are not final.',
    purpose: 'Free tax sites coordinate taxpayers, spouses, preparers, quality reviewers, and site coordinators on the same return while enforcing separation of duties and dated rule checks. This keeps each role, checklist, and practice signature in one workflow.',
    forWhom: 'VITA site coordinators, volunteer preparers, quality reviewers, and tax-site partners',
    where: OWN_SITE,
    guides: ['verify-what-the-rules-require'],
    more: (
      <details className="tools-tip">
        <summary>Before you open it</summary>
        <p id="tool-vita-tax-preparation-note">
          Use one of five practice roles: taxpayer, spouse, preparer, quality reviewer, or site coordinator. All
          households use made-up numbers starting with 900-70. Do not enter real personal or taxpayer information, and
          nothing is sent to the IRS or any tax agency. The site sleeps after 5 to 10 idle minutes, so the first load
          can take a moment (reload once if needed), and practice data resets on wake and every 6 hours awake.
        </p>
      </details>
    ),
  },
```

**Overlap note:** `tool-partner-change-reporting` in `Tools.tsx` (lines 130–144) currently mentions a VITA workflow inside the Community Partner Reporting System (`verify.appliedpolicysystems.com/apply`). Once this standalone row is live, consider trimming that sentence in `tool-partner-change-reporting` or clarifying that this row is the dedicated VITA practice site.

### 2.4 `artifacts/applied-policy-systems/tests/functions/tool-links.test.ts`

Extend assertions to verify `DEFAULT_TOOL_LINKS.vitaTaxPreparation === "https://vita.appliedpolicysystems.com"` and `readToolLinks({ TOOL_URL_VITA_TAX_PREPARATION: "https://vita.example.org/" }).vitaTaxPreparation === "https://vita.example.org/"`.

---

## Step 3: GrahamONeill.com (`Nash0984/graham-oneill-website`)

`GrahamONeill.com` is a static Vite build with no server: tool links are baked in **at build time** from `import.meta.env.VITE_TOOL_URL_*`. Changing a Cloudflare Pages variable requires triggering a rebuild.

### 3.1 `artifacts/personal-portfolio/src/data/tool-links.ts`

Add `'vitaTaxPreparation'` to `TOOL_LINK_IDS`, `TOOL_LINK_SETTINGS`, and `DEFAULT_TOOL_LINKS`:

```ts
export const TOOL_LINK_IDS = [
  'policyNavigator',
  'qcPlatform',
  'partnerReporting',
  'programCases',
  'vitaTaxPreparation',
] as const;

export const TOOL_LINK_SETTINGS: Record<ToolLinkId, string> = {
  policyNavigator: 'VITE_TOOL_URL_POLICY_NAVIGATOR',
  qcPlatform: 'VITE_TOOL_URL_QC_PLATFORM',
  partnerReporting: 'VITE_TOOL_URL_PARTNER_REPORTING',
  programCases: 'VITE_TOOL_URL_PROGRAM_CASES',
  vitaTaxPreparation: 'VITE_TOOL_URL_VITA_TAX_PREPARATION',
};

export const DEFAULT_TOOL_LINKS: ToolLinks = {
  policyNavigator: 'https://navigator.appliedpolicysystems.com',
  qcPlatform: 'https://qc.appliedpolicysystems.com',
  partnerReporting: 'https://verify.appliedpolicysystems.com/apply',
  programCases: '',
  vitaTaxPreparation: 'https://vita.appliedpolicysystems.com',
};
```

### 3.2 `artifacts/personal-portfolio/src/pages/tools.tsx`

Add this row to `TOOLS`. Because `external: true`, the page automatically places it under **Other systems and walkthroughs**. Wording is intentionally distinct from APS per `docs/website-voice.md`:

```tsx
  {
    id: 'tool-vita-tax-preparation',
    name: 'VITA Tax Preparation Practice Site',
    linkId: 'vitaTaxPreparation',
    external: true,
    action: 'Open the practice site',
    testId: 'link-tool-vita-tax-preparation-run',
    answers: 'Walks a practice return across five separate roles, from intake and Form 1040 line checks to quality review, Form 8879 signing, returning-client lookup, and Pennsylvania PA-40 drafts. Covers 2025 and 2026 rules while keeping unfinalized 2026 forms labeled as draft.',
    purpose: 'Shows how a free tax site separates preparation, review, and taxpayer consent so no single account signs off on its own return and every tax figure links to dated authority.',
    forWhom: 'Free tax-site coordinators, preparers, quality reviewers, and public-sector digital teams',
    where: OWN_SITE,
    more: (
      <details className="tools-tip">
        <summary>Before you open it</summary>
        <p id="tool-vita-tax-preparation-note">
          Pick one of five practice accounts: taxpayer, spouse, preparer, quality reviewer, or site coordinator.
          Every sample household uses a 900-70 number, and the site rejects real-looking SSNs. Nothing is sent to the
          IRS or a state agency. It sleeps after 5 to 10 idle minutes (reload once if the first request wakes it) and
          clears visitor edits on wake and every 6 hours awake.
        </p>
      </details>
    ),
  },
```

Optionally add an entry in the `READING` `Map` in `tools.tsx` linking to relevant notes (for example `filingSeason2027AndTd10064` or `electronicTaxAdministrationAndFedStateData` if listed in `src/data/notes`).

**Overlap note:** `tool-partner-change-reporting` in `tools.tsx` also mentions the VITA workflow inside `verify.appliedpolicysystems.com/apply`. Decide whether to trim that sentence when adding this row so visitors know where the standalone VITA practice site lives.

### 3.3 `artifacts/personal-portfolio/tests/tool-links.test.mjs`

- Assert `DEFAULT_TOOL_LINKS.vitaTaxPreparation === 'https://vita.appliedpolicysystems.com'`.
- Add `|up\.railway\.app` to the disallow regex so `DEFAULT_TOOL_LINKS` never regresses to a hosting-provider default domain:
  ```js
  assert.doesNotMatch(Object.values(DEFAULT_TOOL_LINKS).join(' '), /onrender\.com|vercel\.app|up\.railway\.app/);
  ```
- Test `readToolLinks({ VITE_TOOL_URL_VITA_TAX_PREPARATION: 'https://vita.example.org/' })`.

### 3.4 Optional walkthrough video

Both sites already render accessible walkthroughs via `ToolWalkthrough` / `WalkthroughVideo` (MP4, `-poster.jpg`, `.vtt` description track for silent videos, and `.txt` transcript for WCAG 2.2 SC 1.2.1 and 1.2.2) with `preload="none"`. Keep any future VITA walkthrough recording in the same pattern using practice personas only.

---

## Step 4: Verification checklist for both websites

Run inside each website repo after making the edits there:

1. Tool link unit tests (`tests/functions/tool-links.test.ts` and `tests/tool-links.test.mjs`).
2. Copy-voice, metadata, and claims tests (`tests/copy-voice.test.ts`, `tests/copy-voice.test.mjs`, `tests/website-claims.test.ts`, `tests/website-claims.test.mjs`).
3. Security headers check (confirm no `frame-src` or `connect-src` relaxation was added).
4. Browser / accessibility / 320px reflow tests (`tests/browser-pages.test.mjs`, `tests/tools-layout-browser.test.mjs`, `tests/visible-links-and-focus-browser.test.mjs`).
5. Click the live button from each site and verify:
   - Opens `https://vita.appliedpolicysystems.com` (not inside an iframe).
   - Login page shows the five practice roles and the "no real taxpayer data / nothing sent to IRS" notice.
   - `<details>` tip accurately states `900-70` practice numbers, sleep/wake reset, and no IRS transmission.
