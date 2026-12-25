# VITA E-File Product — FTI Data-Flow and Retention Review

Status: **Not approved for production release**
Review date: 2026-09-17
Scope: `artifacts/jawn-vita-efile-diy/` standalone product only. Other JAWN
products are out of
scope; this product has no runtime or compile-time dependency on it.

## 1. Product boundary

- Independent entrypoint: `server/index.ts`; product package:
  `artifacts/jawn-vita-efile-diy/package.json`.
- Product-boundary and source-ownership checks enforce the allowed dependency
  graph.
- Database: dedicated PostgreSQL pool using separate host, port, database,
  runtime-role, and password fields;
  startup requires the restricted `jawn_vita_efile_diy_runtime` role and
  product-local `jawn_vita_efile_diy` schema.

## 2. FTI data flow (authoritative)

Federal Tax Information (FTI) enters, moves, and rests only along the paths
below. Any other flow is a defect.

| #   | Flow                                         | Direction | Protection                                                                                                                         |
| --- | -------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Taxpayer/preparer browser → API (`/api/*`)   | inbound   | TLS (platform), session cookie httpOnly/sameSite, tenant scoping, RBAC                                                             |
| 2   | API → PostgreSQL (returns, intake sessions)  | internal  | tenant-scoped queries, retention tagging `tax_7yr`                                                                                 |
| 3   | API → IRS MeF endpoint (`VITA_MEF_ENDPOINT`) | outbound  | sole approved outbound integration; enforced by outbound allowlist guard (`integrationGuard`), per-attempt transmission audit rows |
| 4   | API → audit / FTI access logs                | internal  | **field keys only, never values**; hash-chained audit entries                                                                      |

### Prohibited flows (enforced, not just documented)

- **Logs:** all server logging passes through the redacting logger
  (`server/platform/logger.service.ts`) which strips FTI-named keys and masks
  SSN-shaped strings before emission.
- **Browser storage:** the client never uses `localStorage`, `sessionStorage`,
  IndexedDB, or client-readable cookies for any application data; session state
  is a server-side httpOnly cookie. Verified by grep and test.
- **Error responses:** the terminal error handler returns only
  `{ error: { code, message, requestId } }` and never echoes request bodies,
  stack traces, or field values to clients.
- **Unapproved integrations:** global outbound HTTP is wrapped at startup; any
  host other than the configured MeF endpoint (and localhost in development)
  is blocked and audit-logged (`UNAPPROVED_INTEGRATION_BLOCKED`). AI/document
  extraction and external calculation services were removed from this product;
  those code paths now fail explicitly instead of calling out.

## 3. Access controls

- Authentication: local credential store (scrypt), express-session.
- Authorization: role-based (`taxpayer`, `vita_preparer`,
  `vita_quality_reviewer`, `vita_site_coordinator`, `admin`); taxpayers can
  access only their own records; all staff access is tenant-scoped.
- Separation of duties: quality review/approval is rejected (422) when the
  reviewer is the preparer of record; lookup failures fail closed (503); every
  violation attempt is audited.
- Consent & signature: a return cannot enter the e-file queue without a
  recorded IRS consent (form version, IP, user agent), a taxpayer e-signature
  (document hash + HMAC), a preparer attestation, and a quality review by a
  different user.

## 4. Auditability

- Successful mutations and required audit evidence commit in one request
  transaction. Transactions that fail or deny access roll back first, then
  persist failure/denial evidence in a separate required transaction before any
  response is sent. Authentication and logout auditing also fail closed. FTI
  reads record **field keys only**.
- New audit entries are tenant-scoped HMAC-SHA-256 chains using a key held
  outside PostgreSQL. Legacy SHA-256 entries remain verifiable during forward
  migration. The runtime role can insert and read audit rows but cannot update,
  delete, or truncate them; database triggers enforce append-only rows.
- The reconstruction service verifies linkage and authenticated digests.
- This database-local chain is tamper evidence, not independent immutable
  archival or legal non-repudiation. Production approval requires separately
  permissioned immutable archive storage and externally verifiable signed
  checkpoints.

## 5. Transmission, rejection, retry, correction

- Transmission requires an explicitly configured `VITA_MEF_ENDPOINT`; there is
  no mock-success path.
- Transient failures (network, 5xx) retry with exponential backoff up to a
  persisted cap; each attempt writes a transmission row.
- Permanent rejections store the reject code/reason and stop; they can only be
  resolved by a correction: an amended return (`isAmended`,
  `originalReturnId`, `amendmentReason`) that must pass the full
  consent/signature/review gate again.

## 6. Retention

- All tax records are tagged `tax_7yr` at creation (IRS Pub 4600 / 7-year
  posture). Retention deadlines are computed, not inferred.
- Expired records are only _marked_ purge-eligible by the sweep; actual purge
  requires site-coordinator approval and is itself audited.
- Legal hold overrides purge eligibility.

## 7. Residual risks / conditions of release

1. The product has login, RBAC enforcement, and a one-time, secret-gated,
   concurrency-safe first-administrator path. It does not yet have invitation,
   password-recovery, or MFA lifecycle support. Privileged access therefore
   does not yet meet NIST SP 800-63B AAL2.
2. Independent immutable audit export, signed checkpoints, verification
   monitoring, audit-capacity/failure alerting, and approved retention evidence
   are not yet implemented.
3. The responsible organization must approve the event-selection, review,
   retention, incident-response, and access-governance procedures required by
   its applicable IRS Publication 1075/4557 obligations. Code alone is not an
   authorization to operate.
4. Production MeF credentials (EFIN, MeF endpoint, certificates) are not part
   of the repository; controlled release requires provisioning them via
   environment secrets only.
5. The product currently supports manual data entry; automated document
   extraction is intentionally disabled (no approved AI integration).
6. The session store is PostgreSQL-backed. Operational evidence must still prove
   timeout, termination, revocation, clock synchronization, backup, restoration,
   and incident-response behavior in the target deployment.

Sign-off: no production approval is asserted. The conditions in §7 are release
gates requiring implementation, organizational ownership, and independent
verification.
