# VITA tax rules page when the rules service is not connected

Found in a browser walkthrough of the demo as the site coordinator. With no rules service connected, the server answers 503 `RULES_CONTRACT_NOT_CONFIGURED`.
The page then showed the server's text, which names two environment settings, still offered the draft form, and said "No VITA drafts are waiting for review", which reads as an empty queue.
Now the page shows "Tax rule drafts are not available here" in plain words and hides the form and queue. Any other load failure shows the server message and also hides the form and queue.
Test: `app/tests/frontend/rulesAdmin.dom.test.ts`.
