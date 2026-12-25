# Post-filing operations and staged readiness

This is an operating runbook, not an authorization or production-readiness
approval. The readiness endpoint is fail-closed: absent, expired, or failed
evidence is `unknown`/`blocked`, and IRS authorization is an independent gate.

## Runbook and monitoring

1. Confirm the restricted runtime role, tenant context, migration history, and
   current audit-HMAC configuration before opening the queue.
2. Monitor `/api/post-filing/report` every 15 minutes. Escalate any overdue
   case, more than 5% of open cases escalated, or average resolution above four
   business days.
3. Provision machine-verifiable evidence through the governed operator path
   (outside this application; the runtime role has SELECT-only access to the
   evidence table). Every pass requires observedAt at or before now, a future
   expiresAt, and nonempty reference and digest. Do not infer IRS
   authorization from code, a successful database check, or a test
   transmission.
4. Quarterly and after every migration, run
   `pnpm ops:post-filing-backup-rehearsal <dump> <vita_disposable_name>`.
   It emits machine-readable JSON with separate table counts/digest, RPO
   (24-hour target), and measured RTO (four-hour target).

Retention eligibility is an aggregate report only. The approved-authority
review query is:

```sql
SELECT count(*) FROM jawn_vita_efile_diy.post_filing_cases
WHERE retention_deadline < now() AND legal_hold = false
  AND status IN ('resolved','closed');
```

There is intentionally no deletion endpoint. An approved records authority
must review the result, preserve legal holds, record disposition authority,
and execute a separately reviewed maintenance job. Suspected cross-tenant
access, audit-chain failure, or FTI exposure is an incident: stop the affected
operation, preserve evidence, notify the coordinator/admin, and follow the
organization incident plan.

## Capability reconciliation

The current catalog is authoritative for inventory only and explicitly says
that membership does not prove authority, correctness, conformance, readiness,
or owner approval. Current states below are quoted from
`governance/jawn-capability-catalog.json`; this feature does not upgrade them.

| Capability | Current catalog state | This implementation / evidence gap |
|---|---|---|
| `efile_readiness` | `partial_runtime` | Case/readiness gates exist; complete IRS validation and credential gates remain unproven. |
| `irs_mef_transmission` | `partial_runtime` | Existing transmission code is preserved; no EFIN, certificates, endpoint, or IRS acceptance evidence is supplied. |
| `efile_acknowledgement_handling` | `partial_runtime` | Existing acknowledgement path remains; external acknowledgement authorization/evidence is not created here. |
| `efile_reject_correction_and_retransmission` | `partial_runtime` | Amendment cases coordinate follow-up only; correction/transmission controls and authority remain external gaps. |
| `refund_status_assistance` | `unassessed` | Refund-delay cases and safe notes coordinate assistance; no authoritative refund-status integration is evidenced. |
| `records_retention` | `partial_runtime` | Deadline/legal-hold fields and aggregate eligibility exist; approved disposition authority and rehearsal evidence remain required. |
| `immutable_decision_records` | `partial_runtime` | Append-only case events and tamper-evident audit are implemented; governance certification is not. |
| `chain_of_custody` | `unassessed` | Event/audit linkage exists; complete document custody evidence is not established by cases. |
| `document_and_object_storage` | `partial_runtime` | Case aggregate stores no documents; existing storage controls and evidence remain the source of truth. |
| `fti_security_and_auditing` | `partial_runtime` | RLS, restricted role, safe fields, and audit redaction are implemented; broader product FTI control evidence is incomplete. |
| `operational_readiness_certification` | `partial_runtime` | Staged gates and backup rehearsal provide evidence inputs; no owner certification or approval is claimed. |

Amendment handling is case coordination only. It cannot bypass new consent,
signature, quality-review, separation-of-duties, or transmission requirements,
and does not change existing e-file endpoint semantics.

## Non-authoritative pattern survey

The following public repositories were surveyed for patterns only:
`codeforamerica/vita-min`, `ustaxes/UsTaxes`,
`ministryofjustice/laa-manage-your-civil-cases`, `openworkflowdev/openworkflow`,
`pgbackrest/pgbackrest`, `tax-logic-core/tax-logic-core`, and
`openaccountants/openaccountants`. Their licenses, maintenance health, scope,
and deployment assumptions differ and must be independently verified. None is
an authority for IRS, tax, security, retention, or accessibility approval, and
none is evidence that this product is ready.

## Primary sources and AI boundary

Reference candidates (not product authorization), retrieved 2026-09-17:

* [IRS Publication 4299](https://www.irs.gov/pub/irs-pdf/p4299.pdf)
* [IRS Publication 4557](https://www.irs.gov/pub/irs-pdf/p4557.pdf)
* [IRS Publication 1345](https://www.irs.gov/pub/irs-pdf/p1345.pdf)
* [NIST CSF 2.0](https://www.nist.gov/cyberframework)
* [NIST SP 800-53 Rev. 5](https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final)
* [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

AI may assist retrieval or drafting only after approval. It may never calculate
tax, decide case outcomes, or transmit a return without human review. No AI is
enabled by this task.