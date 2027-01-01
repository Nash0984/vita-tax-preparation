# Automated accessibility checks (WCAG 2.2 AA)

Two test files run with the normal suite. They find what a program can find. They do not replace a person using a screen reader.

## What runs

| Test | What it checks |
|---|---|
| `app/tests/frontend/accessibility.dom.test.ts` | axe-core 4.14 with the tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa on all 20 pages, rendered through the whole app with made-up data. Covers names, labels, roles, headings, landmarks, ARIA use and duplicate ids. A sanity test confirms axe flags a known-bad snippet. A coverage test fails when a page is added to `App.tsx` without being added here. |
| `app/tests/frontend/contrast.test.ts` | Reads both stylesheets and checks every text color against its background (4.5:1, SC 1.4.3), the input border and focus outline (3:1, SC 1.4.11), the 2 px focus outline, and that every `var(--x)` used anywhere is defined. |

axe cannot judge contrast in jsdom because jsdom has no layout, so the contrast test works from the stylesheet. It covers colors that stylesheets and the Site Administration inline styles set. It cannot see an image, a gradient or a color that script computes.

## Findings fixed

- The Site Administration page used seven `--color-*` custom properties that no stylesheet defined. The browser drops an undefined `var()`, so the week and month toggle showed no background difference between the chosen and unchosen button, and muted text fell back to the inherited color. `ui-lite.css` now defines the seven names as aliases of the `--ui-*` tokens. The contrast test confirms each pairing passes 4.5:1.
- One rule in `post-filing.css` used a translucent white background. The test composites it over the page color and it passes.

## Not changed

The public Accessibility page says the site follows WCAG 2.1 AA. The project target is 2.2 AA. The page text stays until a person has tested, because the page states a conformance claim.

## What a person still has to try

Use one desktop screen reader with its usual browser (NVDA with Firefox, or VoiceOver with Safari) and one phone reader (VoiceOver on iPhone or TalkBack on Android). Use a keyboard with no mouse for steps 1 to 8.

1. Open the sign-in page. Tab to the first control and confirm the skip link appears and moves focus to the main area.
2. Sign in as each role: taxpayer, spouse, preparer, quality reviewer and site coordinator. Confirm the screen reader announces the new page title and the heading after the page changes. Single-page apps often stay silent here.
3. On the intake page, leave a required field empty and submit. Confirm the error is read aloud and focus lands on the first problem.
4. Fill the intake form with the keyboard alone, including the select lists and the checkbox.
5. On the federal estimate, submit a result. Confirm the result is announced without moving focus away from the button.
6. Open a dialog (any confirm dialog). Confirm focus enters it, Tab stays inside, Escape closes it, and focus returns to the button that opened it.
7. Trigger a toast message. Confirm it is read once and does not steal focus.
8. Read the Site Administration tables by row and column. Confirm each cell is read with its header.
9. Zoom the browser to 200 percent and 400 percent. Confirm nothing is cut off and no horizontal scrolling is needed for the main content (SC 1.4.10).
10. Turn on high contrast or forced colors mode. Confirm buttons and fields keep visible edges.
11. On the phone, rotate the screen and confirm the layout follows (SC 1.3.4), and that tap targets are at least 24 by 24 CSS pixels (SC 2.5.8).
12. Read the sign-in and consent text aloud with the screen reader. Confirm the reading order matches the visual order.

Record the reader, browser, version and result for each step before the Accessibility page changes its claim.
