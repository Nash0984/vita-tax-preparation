/**
 * Narrow screens (WCAG 2.2 SC 1.4.10, 320 CSS px): a wide table scrolls inside its card,
 * so the page itself never scrolls sideways. A browser check at 375px found the
 * Prepare, Assign and Site coordinator pages 433 to 540px wide. jsdom has no
 * layout, so this test reads the stylesheet rule.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.resolve(process.cwd(), 'source/components/ui-lite/ui-lite.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

describe('card reflow', () => {
  const card = /\n\.ui-card\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  it('lets a card shrink inside a grid and scroll its wide content', () => {
    expect(card).toMatch(/min-width:\s*0/);
    expect(card).toMatch(/max-width:\s*100%/);
    expect(card).toMatch(/overflow-x:\s*auto/);
    // Visually hidden helper text is absolutely positioned and escapes the scroller without this.
    expect(card).toMatch(/position:\s*relative/);
  });
});

describe('site coordinator dashboard grids', () => {
  const page = readFileSync(path.resolve(process.cwd(), 'source/pages/VitaSiteAdmin.tsx'), 'utf8');
  it('never asks a grid column to be wider than the screen', () => {
    // A bare minmax(500px, 1fr) forced the page to 540px wide on a 375px phone.
    expect(page).not.toMatch(/minmax\(\d+px,\s*1fr\)/);
  });
});
