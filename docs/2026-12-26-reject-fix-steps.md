# Reject fix steps

Each rejected return in the "Taxpayers to tell about a rejection" panel now lists the steps a volunteer follows: check names and Social Security numbers, review dependents, confirm last year's income amount, or read the reason and fix it. Every list ends with telling the taxpayer and recording it.
The steps restate the process promised by `explainRejection` and carry no tax figures. Code: `fixSteps` in `app/source/lib/returnStatus.ts`. Tests: `rejectFixSteps.test.ts`, `rejectNotices.dom.test.ts`.
Not built: Spanish text and grade-6 checking (needs the plain-language-jawn Fact-Lock service, which is outside this repo).
