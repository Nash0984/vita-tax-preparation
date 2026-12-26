/** Focus ring and visited-link rules, read from the stylesheet (jsdom has no layout). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  path.resolve(process.cwd(), 'source/components/ui-lite/ui-lite.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

describe('focus ring and visited links', () => {
  it('draws a 4px focus outline with a 2px offset', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*4px solid[^}]*outline-offset:\s*2px/);
  });

  it('colors visited links in page content differently from unvisited ones', () => {
    expect(css).toMatch(/a:visited\s*\{[^}]*color:\s*#54278f/i);
  });
});
