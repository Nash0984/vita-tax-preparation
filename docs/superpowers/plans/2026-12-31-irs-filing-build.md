# IRS filing build Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build everything that can be built before the IRS application, for tax year 2026 federal, Pennsylvania and Maryland filing.

**Architecture:** Phase 1 (Tasks 0 to 4) needs no IRS or state document and is specified in full. Phase 2 needs documents that only registration releases, so each workstream gets its own plan when its document arrives. Nothing here sends a return to any agency.

**Tech Stack:** Node 26, pnpm 10.28.0, Express, TypeScript, Vitest, `xml2js`, `xmllint-wasm`, PostgreSQL 16.

**Spec:** No separate design doc. The owner's direction (2026-12-31): build everything first, then apply for IRS numbers and approvals.

## What the repo has today

| Area | State | Evidence |
| --- | --- | --- |
| TY2025 federal XML | Partial. Full schema test skips without the IRS bundle. | `server/tax/form1040XmlGenerator.ts`, `tests/integration/form1040-mef-amounts.test.ts` |
| TY2026 federal XML | Missing. A review document marked `forFiling="false"` stands in. | `server/filing/taxYear2026Return.ts` |
| Transmission | POSTs raw XML to a "filing bridge". No SOAP, WS-Security or certificate. | `server/filing/mefTransmission.service.ts` |
| Pennsylvania XML | Validated only against an envelope schema written in this repo. | `integrations/state/schema/xsd/pa-efile-pa40.xsd` |
| Maryland XML | No schema validation. Marked prototype. | `server/tax/form502XmlGenerator.ts` |
| Real taxpayer data | Refused only in demo mode. | `server/identity/demoGuards.ts` |

## What already exists elsewhere (searched 2026-12-31)

Searched: code search across the owner's repositories, a partial Google Drive full-text search, and IRS Direct File.

| Source | What it has | Use it for |
| --- | --- | --- |
| [IRS Direct File](https://github.com/IRS-Public/direct-file) (public domain, CC0) | Java `submit` and `status` services on the IRS MeF SDK (`gov.irs.mef`), submission packaging, acknowledgement polling, a fact dictionary of tax rules. No `.xsd` files. | Design of the IRS A2A client. MeF field patterns. |
| `jawnarch`, `artifacts/jawn-vita-efile-diy` | Earlier copy of this app. The 1040 and 502 generators are identical. Queue and transmission files here differ. | Nothing to copy. |
| `jawnarch`, `research/sources/S3-publication-4164-rev-12-2025-.md` | Text of Pub 4164. | Reference, after checking the current revision. |
| `JAWNmono1`, `programs/vita/modernizedEFile*.ts` | Session pool, circuit breaker, credential expiry check, hand-written SOAP. Its `SubmitReturnReq` messages differ from the SDK's `SendSubmissions`. | Ideas for retry and expiry checks only. |
| `JAWNmono1`, `integrations/state/schema/xsd/` | Federal, Maryland and PA schemas written in-house. `NOTICE.md` says element names were checked against public IRS stylesheets. | Not official. The stylesheets can help with element names. |
| `JAWNmono1`, `programs/vita/eFileQueue.service.ts` | A Maryland "iFile API" sender. Not checked against any Comptroller specification. | Do not copy. |
| `partner-change-reporting`, `mef-xml.js` | 1040 and 502 preview XML that claims no schema validation. | Nothing to copy. |

**Effect on Phase 2:** Plan the IRS A2A client as a small Java service built on the IRS MeF SDK, behind the `MefTransport` interface from Task 3. Do not hand-write the SOAP and signing layer in TypeScript. The SDK comes from the IRS after registration.

## Global Constraints

- Test data uses SSNs in the `900-70-xxxx` range only.
- No live IRS or state endpoint is configured or contacted.
- Never edit migrations `0000` to `0016`.
- Every filing gate fails closed: missing configuration, schema or approval blocks the action.
- No XML element name is invented. It comes from an official schema or publication.
- Keep the accessibility statement wording and the unassigned intake policy unchanged.
- All commands run from `app/`. The full gate is `../scripts/verify.sh`.

## Review Focus

- A schema folder exists but is empty or partial: the result is `no_schema_pack` or `invalid`, never `valid` (Task 2).
- An environment value has surrounding spaces or a wrong digit count: it counts as missing (Task 1).
- Demo mode runs with a software ID or ETIN set: startup refuses (Task 1).
- A production server without live-data approval receives a real-looking SSN: HTTP 422 (Task 4).
- The bridge times out after the IRS may have received the return: status stays `transmitted` and existing retry rules apply (Task 3).

---

# Phase 1: buildable now

### Task 0: Owner approval to change the safety boundary

**Files:** Modify: `AGENTS.md` (the "Practice data only / no IRS transmission" bullet)

- [ ] **Step 1:** Owner approves this replacement wording.

```markdown
- **Filing boundary:** Agents may build IRS and state transmission code and test it against local mocks. Never use real taxpayer SSNs or ITINs, never commit credentials or certificates, and never contact a live or test agency endpoint without the owner's explicit instruction. Keep `demoGuards.ts`, `integrationGuard.ts` and the live-data gate fail-closed.
```

- [ ] **Step 2:** Commit `docs(agents): allow building transmission code against mocks`.

### Task 1: One source for IRS identifiers

**Files:**
- Create: `app/server/filing/mefIdentity.ts`
- Modify: `app/server/filing/eFileQueueService.ts` (the `softwareId` option), `app/server/identity/demoMode.ts` (`FILING_SETTINGS`)
- Test: `app/tests/filing/mefIdentity.test.ts`, `app/tests/identity/demoMode.test.ts`

**Interfaces:**
- Produces: `readMefIdentity(env: NodeJS.ProcessEnv): { efin?: string; softwareId?: string; etin?: string; missing: string[] }`
- Variables: `jawn_vita_efile_diy_mef_efin` (6 digits), `jawn_vita_efile_diy_mef_software_id` (8 digits), `jawn_vita_efile_diy_mef_etin` (5 digits).

- [ ] **Step 1: Write the failing tests**

```ts
it('reports every missing or malformed identifier', () => {
  expect(readMefIdentity({ jawn_vita_efile_diy_mef_efin: ' 12345 ' })).toEqual({
    missing: ['jawn_vita_efile_diy_mef_efin', 'jawn_vita_efile_diy_mef_software_id', 'jawn_vita_efile_diy_mef_etin'],
  });
});
it.each(['jawn_vita_efile_diy_mef_software_id', 'jawn_vita_efile_diy_mef_etin'])('refuses demo mode with %s', name => {
  expect(() => assertDemoModeCompatible({ VITA_DEMO_MODE: 'on', [name]: '1' })).toThrow(name);
});
```

- [ ] **Step 2:** Run `pnpm exec vitest run tests/filing/mefIdentity.test.ts tests/identity/demoMode.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Replace the `'MD-BENEFITS-PLATFORM'` placeholder with `readMefIdentity(process.env).softwareId`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(filing): read IRS identifiers in one place`.

### Task 2: Schema gate that waits for official schemas

**Files:**
- Create: `app/server/filing/schemaGate.ts`
- Test: `app/tests/filing/schemaGate.test.ts`, fixtures under `app/tests/fixtures/schema-pack/`

**Interfaces:**
- Produces: `validateAgainstSchemaPack(xml: string, pack: { dir: string | undefined; entry: string }): Promise<{ status: 'valid' } | { status: 'invalid'; errors: string[] } | { status: 'no_schema_pack' }>`
- `entry` is a path inside `dir`. The pack's folder layout is kept, because IRS schemas include files across folders.

- [ ] **Step 1: Write the failing tests** with a two-folder fixture: `main/Return.xsd` includes `../common/Types.xsd`, which limits `TaxYr` to four digits.

```ts
it('accepts a matching document', async () => {
  await expect(validateAgainstSchemaPack('<Return><TaxYr>2026</TaxYr></Return>', pack)).resolves.toEqual({ status: 'valid' });
});
it('rejects a value the included file forbids', async () => {
  expect((await validateAgainstSchemaPack('<Return><TaxYr>26</TaxYr></Return>', pack)).status).toBe('invalid');
});
it.each([undefined, '/nonexistent', emptyDir])('reports no schema pack for %s', async dir => {
  await expect(validateAgainstSchemaPack('<Return/>', { dir, entry: 'main/Return.xsd' })).resolves.toEqual({ status: 'no_schema_pack' });
});
```

- [ ] **Step 2:** Run `pnpm exec vitest run tests/filing/schemaGate.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with `xmllint-wasm` `validateXML` and its `preload` option. If nested includes fail there, run system `xmllint --schema` in the pack folder.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(filing): validate XML against a supplied schema pack`.

### Task 3: Separate the transport from the filing rules

**Files:**
- Create: `app/server/filing/mefTransport.ts`
- Modify: `app/server/filing/mefTransmission.service.ts` (`transmit`)
- Test: `app/tests/filing/mefTransport.test.ts`

**Interfaces:**
- Produces: `interface MefTransport { send(input: { submissionId: string; xml: string }): Promise<{ httpStatus: number; body: string }> }`
- Produces: `bridgeTransport(endpoint: string): MefTransport`. It keeps today's headers, `redirect: 'manual'`, 15 second timeout and 2 MiB body limit. Network errors are thrown.

A later IRS A2A client implements `MefTransport`. The status, retry and audit rules stay where they are.

- [ ] **Step 1: Write the failing test**

```ts
it('posts the signed XML unchanged with the submission ID', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<ok/>', { status: 200 }));
  await expect(bridgeTransport('https://bridge.test').send({ submissionId: 'id-1', xml: '<Return/>' }))
    .resolves.toEqual({ httpStatus: 200, body: '<ok/>' });
  expect(fetchMock).toHaveBeenCalledWith('https://bridge.test', expect.objectContaining({
    body: '<Return/>', redirect: 'manual', headers: { 'Content-Type': 'application/xml', 'X-MeF-Submission-ID': 'id-1' },
  }));
});
```

- [ ] **Step 2:** Run `pnpm exec vitest run tests/filing/mefTransport.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement, and have `transmit` call `bridgeTransport(endpoint).send(...)`.
- [ ] **Step 4:** Run `pnpm exec vitest run tests/filing tests/integration/efile.test.ts tests/services/mefSubmissionAck.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `refactor(filing): put MeF sending behind a transport interface`.

### Task 4: Live-data gate and honest footer

**Files:**
- Modify: `app/server/identity/demoGuards.ts` (`refuseRealIdentifiers`), `app/source/components/Layout.tsx` (footer)
- Test: `app/tests/identity/demoGuards.test.ts`, `app/tests/frontend/practiceBanner.dom.test.ts`

**Interfaces:**
- `refuseRealIdentifiers` also applies when `NODE_ENV === 'production'` and `VITA_LIVE_DATA !== 'approved'`.
- Outside demo mode the 422 code is `LIVE_DATA_NOT_APPROVED`.

- [ ] **Step 1:** Write failing tests: production without approval returns 422 for `{ ssn: '123-45-6789' }`; `VITA_LIVE_DATA: 'approved'` calls `next()`; `900-70-0601` calls `next()`; `VITA_LIVE_DATA: 'yes'` returns 422.
- [ ] **Step 2:** Run `pnpm exec vitest run tests/identity/demoGuards.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Set the non-demo footer to: `VITA Tax Filing cannot send returns to the IRS or a state yet. Do not enter real taxpayer information.`
- [ ] **Step 4:** Run `../scripts/verify.sh`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(identity): refuse real identifiers until live data is approved`.

---

# Phase 2: waits on documents

Each row becomes its own plan when its input arrives.

| Workstream | Input needed | How to get it | Build |
| --- | --- | --- | --- |
| TY2026 federal XML | TY2026 Form 1040 schemas and business rules | e-Services mailbox, after listing as Software Developer | Generator, schedules, schema tests, open `eFileIsOpenFor(2026)` |
| IRS A2A client | Pub 4164, IRS MeF SDK, certificate, system ID | Pub 4164 is public. The rest comes through e-Services. | Java service on the SDK: submission package, sending, acknowledgements |
| Pennsylvania | Official PA MeF schemas | Signed letter of intent to the Department of Revenue | Replace the repo's envelope schema |
| Maryland | Official Form 502 MeF schemas | Letter of intent to the Comptroller | Rebuild `form502XmlGenerator.ts` to the schema |
| Security | Pub 1345 and Pub 4557 requirements | Public | Written security plan, review, retention and incident steps |
| IRS testing | ATS scenarios, ETIN, software ID | After the application | Run the scenarios |

## Order and dates

- The IRS application can take up to 45 days. Filed on 2026-12-31, the answer may arrive about 2027-02-14.
- The federal XML and A2A workstreams cannot finish without the application. The application is the first owner step after Phase 1.
- Pennsylvania and Maryland testing run after federal identifiers exist.
