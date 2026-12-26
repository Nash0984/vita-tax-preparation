# Narrow screen reflow

A browser check at 375px wide (a phone) found three pages that scrolled sideways: Prepare returns (page 495px), Assign intakes (page 382px) and Site coordinator dashboard (page 540px).
Fixes: a card now shrinks to the screen and scrolls wide tables inside itself, and is the containing block for hidden helper text so that text cannot widen the page. The dashboard's grid columns no longer ask for a fixed 500px or 300px minimum.
After the fix all 16 signed-in and public pages checked measure 375px wide. An axe run in the same browser found no violations on those 16 pages.
Tests: `app/tests/frontend/reflowStyles.test.ts`. WCAG 2.2 SC 1.4.10 (reflow).
