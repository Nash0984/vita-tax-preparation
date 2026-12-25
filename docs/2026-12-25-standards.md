# Standards followed (2026-12-25)

Owner rule: follow industry-standard best practice. This page says which standards guide the build and what checks each one today. A standard is not claimed as met unless the Check column names a test or job that runs.

| Standard | Applies to | Check today | Status |
| --- | --- | --- | --- |
| IRS Pub 1075 (safeguards for federal tax information) | SSN handling, logging, access | Tests: SSN masked on the PA-40 preview PDF, SSN absent from logs and audit rows (`tests/vita/formPA40.test.ts`, `tests/e2e/auditReconstruction.test.ts`), ERO PIN absent from logs and stored encrypted (`tests/vita/form8879Ceremony.test.ts`) | Partial. No review of the whole system against Pub 1075 has been done. |
| IRS Pub 4557 (safeguarding taxpayer data) | Data retention, access | None yet | Not checked. Seasonal deletion is stage 7. |
| IRS Pub 1345 section 4.2.2 (Form 8879) | E-signature ceremony | Tests for PIN range, taxpayer-first order, content binding, duplicate refusal | Covered for the rules the code implements. |
| IRS Pub 5101 quality review, 7 CFR 275.11(b) | Separation of duties | Tests: unknown preparer or reviewer is denied (`tests/vita/separationOfDuties.test.ts`, `tests/vita/sodMiddleware.test.ts`) | Covered at the route middleware and the ceremony. The e-file queue gate is not yet changed. |
| OWASP ASVS | Web app | None yet | Not checked. A CI job is planned for stage 5. |
| WCAG 2.2 AA | Screens | `app/scripts/accessibility-audit.ts` exists from the extraction. Not run in CI. | Not checked. |
| NIST SP 800-63B | Sign-in, passwords | `tests/services/passwordPolicy*.test.ts` cover the minimum length rule | Partial. Passkey and development sign-in are stage 7. |
| NIST SP 800-53 (AU, IA, SC families) | Audit, authenticators, encryption | Audit hash chain tests (`tests/e2e/auditReconstruction.test.ts`) | Partial. |
| Dependency audit | Supply chain | None yet | Planned for stage 5 (CI). |
| Secret scanning | Supply chain | None yet | Planned for stage 5 (CI). |
| Conventional commits | Git history | None | Followed by hand. A commit-message check is planned for stage 5. |

## Decisions recorded here

- A preview PDF masks every SSN to the last four digits (`XXX-XX-1234`). Only the XML payload carries the full number. Decided by the owner on 2026-12-25.
- Authorization checks fail closed. A missing or blank ID, a lookup that finds nothing, and a lookup that errors are all denials.
- Citations are labelled `unapproved_reference_candidate` until someone checks them against the official text.
