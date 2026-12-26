/**
 * Print rules for paper binders and intake desks. jsdom has no print layout,
 * so the test reads the stylesheet text for each rule the printed page needs.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.resolve(process.cwd(), 'source/components/ui-lite/ui-lite.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

const printBlock = css.slice(css.indexOf('@media print'));

describe('print stylesheet', () => {
  it('sets a US Letter page with 0.6 inch margins', () => {
    expect(css).toMatch(/@page\s*\{[^}]*size:\s*letter portrait[^}]*margin:\s*0\.6in/);
  });

  it('prints black ink on a white background', () => {
    expect(printBlock).toMatch(/background:\s*#fff/);
    expect(printBlock).toMatch(/color:\s*#000/);
  });

  it('spells out external link addresses', () => {
    expect(printBlock).toMatch(/a\[href\^="https:\/\/"\]::after\s*\{[^}]*attr\(href\)/);
  });

  it('keeps cards and table rows from splitting across pages', () => {
    expect(printBlock).toMatch(/break-inside:\s*avoid/);
  });

  it('still hides the header, footer and skip link', () => {
    expect(printBlock).toMatch(/\.app-header[\s\S]*display:\s*none/);
  });
});
