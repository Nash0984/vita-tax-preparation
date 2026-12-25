# Reject notice panel

Pub 5838 chapter 6: the taxpayer is told about a rejection within 24 hours. The server already tracked it (`GET /api/efile/rejected`, `POST /api/efile/:id/reject-notice-advised`, migration 0011) but no screen showed it, so a rejection could sit past 24 hours unseen.

The Quality review and e-file page now starts with a card "Taxpayers to tell about a rejection" when any rejected return has no recorded notice:
- Each row: the return, the IRS code and reason, and a badge. "Tell the taxpayer within 6 hours" while time is left, "Overdue by 3 hours 15 minutes" when late, "Overdue: no due time is on record" when the due time is missing (the server counts a missing time as overdue).
- Overdue rows come first.
- "The taxpayer was told" records the notice. A return already marked, or no longer rejected, answers 409 and the message shows on the card.
- Returns already advised do not appear. With nothing to tell, the card is not shown.

Tests: `rejectNotices.dom.test.ts`, `reviewQueue.dom.test.ts` (unchanged and passing), and the `/quality-review` axe entry now has an overdue and a due row.

Not done: a filter for overdue returns on the taxpayer dashboard, and an alert outside the queue page.
