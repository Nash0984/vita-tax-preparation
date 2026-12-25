# Source-conflict register (2026-12-25)

Approach follows PolicyEngine's practice: when sources disagree, the disagreement is written down with the reading the code takes and the tests that pin it, so no one picks a winner by accident. Scope is Pennsylvania and Maryland, next to the federal citations. Maryland is one jurisdiction among several.

Nothing here is approved. Every citation in `app/server/vita/rules/citations.ts` is labelled `unapproved_reference_candidate` and every entry below is unapproved and open. A person with the official code decides, then changes the registry and the register together.

The machine-readable copy is `app/server/vita/rules/sourceConflicts.ts`. `app/tests/vita/sourceConflicts.test.ts` fails when this note, the register and the registry drift apart.

## Conflicts

### pa-flat-rate: Pennsylvania personal income tax rate

| Source | Where | Cites |
| --- | --- | --- |
| A | PA-40 generator header comment | 72 P.S. § 7307 |
| B | IEE citation corpus, in the registry | 72 P.S. § 7302 |

- Reading the app takes: B, 72 P.S. § 7302. The PA-40 header still cites A.
- Pinned by: `citations.test.ts` ("adds Pennsylvania authority for income tax"), `sourceConflicts.test.ts`.
- To resolve: read the Pennsylvania Tax Reform Code at the official site, name the section that imposes the rate, update the registry and the PA-40 header together.

### pa-tax-forgiveness: Pennsylvania Tax Forgiveness credit (Schedule SP)

| Source | Where | Cites |
| --- | --- | --- |
| A | PA-40 generator header and `getTaxForgivenessPct` comment | 72 P.S. § 7307.7 |
| B | IEE citation corpus, in the registry | 72 P.S. § 7314 |

- Reading the app takes: B, 72 P.S. § 7314. The PA-40 comments still cite A.
- Pinned by: `citations.test.ts` ("cites Pennsylvania tax forgiveness only with Pennsylvania authority"), `sourceConflicts.test.ts`.
- To resolve: read the official code for the credit and the PA-40 instructions for Schedule SP, update the registry and the PA-40 comments together.

### md-eitc: Maryland earned income credit

| Source | Where | Cites |
| --- | --- | --- |
| A | IEE citation corpus, in the registry | MD Tax-General § 10-701 |
| B | none found in this repository | |

- Reading the app takes: A, MD Tax-General § 10-701. It has no second source and has not been confirmed.
- Pinned by: `citations.test.ts` ("puts federal authority before state authority"), `sourceConflicts.test.ts`.
- To resolve: check the section number against the Maryland Tax-General Article at the official site.

### md-ctc: Maryland child tax credit

| Source | Where | Cites |
| --- | --- | --- |
| A | IEE citation corpus, in the registry | MD Tax-General § 10-751 |
| B | none found in this repository | |

- Reading the app takes: A, MD Tax-General § 10-751. It has no second source and has not been confirmed.
- Pinned by: `sourceConflicts.test.ts`.
- To resolve: check the section number against the Maryland Tax-General Article at the official site.

## What this does not cover

- Dollar amounts. They live in `@workspace/policy-parameters` and have their own citations (see `docs/2026-12-25-dated-parameters.md`).
- Whether either reading is right. No one has compared them with the official code.
- Conflicts nobody has noticed. Add an entry when one turns up.
