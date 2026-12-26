# Common e-file rejects

The ten rejects a VITA site sees most now each have their own explanation for the taxpayer and fix steps for the volunteer. The app picks them by the IRS rule number.

Source, read 2026-12-26: Publication 4012 (Rev. 10-2026), "Top Reject Codes", https://www.irs.gov/pub/irs-pdf/p4012.pdf , and the rule pages at `https://www.irs.gov/filing/free-file-fillable-forms/<rule>`.

| Rule | Meaning |
| --- | --- |
| F8962-070 | Form 8962 is missing |
| IND-181 (and 180, 182, 183, 995, 996) | An IP PIN is missing or wrong |
| R0000-500 | Taxpayer name and number do not match |
| F1040-065 | Every total is zero |
| R0000-503 | Spouse name and number do not match |
| FW2-502 | Employer number on a W-2 does not match |
| R0000-902 | A return was already accepted for this number |
| R0000-504 | Dependent name and number do not match |
| R0000-507 | A dependent was already claimed on another return |
| SEIC-F1040-501 | Child on Schedule EIC does not match |

What this fixed: the steps were picked by words in the IRS message. "SSN" is in most messages, so a dependent claimed on another return got the steps for a mistyped number. An all-zero return was explained as a problem with last year's income, because its message says "AGI". A test also had rule 504 down as "already claimed", which is rule 507.

An all-zero return is now stopped before the filing document is built, with a plain reason. A return with income, a loss, a credit or tax withheld is not stopped.

Not built: the app has no place to enter an IP PIN, and it does not make Form 8962. It keeps only the first error when the IRS sends several.

Code: `app/shared/commonRejects.ts`, `app/source/lib/returnStatus.ts`, `validateTaxReturn` in `app/server/filing/eFileQueueService.ts`. Tests: `app/tests/filing/commonRejects.test.ts`, `app/tests/filing/separateSignatures.test.ts`, `app/tests/frontend/consentDeclined.dom.test.ts`.
