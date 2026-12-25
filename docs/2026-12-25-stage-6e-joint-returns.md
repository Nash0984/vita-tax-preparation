# Stage 6e: joint returns need both signatures

Source: Pub 5838 (Rev. 10-2026) section 5-5, as quoted in the stage 6 plan: joint filers both sign before the return is e-filed or a copy is given.

## What the existing check covered

Nothing for the spouse. `assertReadyForQueue` checked one taxpayer signature by the owning account. The signature route accepted only `taxpayer` and `preparer`. A married filing jointly return with one signature was ready for the queue, and the printable copy had no signature condition. The first new test shows it: a joint return with every other approval and no linked spouse failed the old check.

## What changed

- Migration 0012 adds `federal_tax_returns.spouse_user_id`.
- `POST /api/returns/:id/spouse { spouseUsername }` (preparer, coordinator, admin) links the spouse's own active taxpayer account to a married filing jointly return. One answer covers an unknown name, a staff account, an inactive account and the filer's own account. Linking voids the XML, review and signatures, because it changes who signs. Audit event `VITA_RETURN_SPOUSE_LINKED`.
- `POST /api/signature` accepts `signerRole: "spouse"` from the linked spouse only. The owner, other taxpayers and staff get 403 or 404 and a forgery audit row. A spouse signature on a return that is not joint answers 422 `NOT_JOINT_RETURN`.
- Readiness adds `spouse_not_linked`, `spouse_signature` and `spouse_signature_matches_return` for a joint return. A single filer is unchanged.
- `GET /api/returns/:id/pdf` answers 409 `SPOUSE_SIGNATURE_REQUIRED` to a taxpayer on a joint return until both signatures verify against the stored XML. Staff keep access to print drafts. The linked spouse may fetch the copy.

## Not done

- The Form 8879 ceremony (`/api/form8879`) still carries the primary taxpayer only. Form 8879 for a joint return has a signature line for each spouse, so the ceremony needs a spouse step before a joint return can complete it. Until then a joint return can pass the signature check here and still stop at the ceremony check.
- No screen lets a spouse sign. `ConsentSignature` signs as the taxpayer.
- Both spouses consenting to e-file separately is not required here. Pub 5838 5-5 speaks of signatures only.
