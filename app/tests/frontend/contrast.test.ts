/**
 * Color contrast checked from the stylesheet (WCAG 2.2 SC 1.4.3 text 4.5:1, SC 1.4.11
 * non-text 3:1). jsdom has no layout, so axe cannot do this. The check reads
 * the app's two stylesheets, resolves var() tokens, and tests each rule
 * that sets a text color. A rule that sets a color this test cannot read fails the test.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), 'utf8');
const SHEETS = [
  { file: 'source/components/ui-lite/ui-lite.css', surfaces: ['--ui-bg', '--ui-surface', '--ui-surface-muted'] },
  { file: 'source/pages/post-filing/post-filing.css', surfaces: ['--pf-bg', '--pf-surface'] },
];
const TEXT_RATIO = 4.5;
const NON_TEXT_RATIO = 3;
const KEYWORDS = new Set(['inherit', 'transparent', 'currentcolor', 'none', 'initial', 'unset']);
// Rounded to 2 decimals the way contrast reports are read.
const round = (n: number) => Math.round(n * 100) / 100;

type Rule = { selector: string; declarations: Map<string, string> };

function parseRules(source: string): Rule[] {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  // Flat rules only: "selector { prop: value; ... }". Nested at-rules are handled by the inner match.
  for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = new Map<string, string>();
    match[2]!.split(';').forEach(part => {
      const index = part.indexOf(':');
      if (index > 0) declarations.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
    });
    match[1]!.split(',').forEach(selector => rules.push({ selector: selector.trim().replace(/\s+/g, ' '), declarations }));
  }
  return rules;
}

const RULES_BY_SHEET = SHEETS.map(sheet => ({ ...sheet, rules: parseRules(read(sheet.file)) }));
const RULES = RULES_BY_SHEET.flatMap(sheet => sheet.rules);
const TOKENS = new Map<string, string>();
RULES.forEach(rule => rule.declarations.forEach((value, name) => {
  if (name.startsWith('--')) TOKENS.set(name, value);
}));

function resolve(value: string): string {
  const match = /^var\((--[a-z-]+)\)$/.exec(value);
  if (!match) return value;
  const token = TOKENS.get(match[1]!);
  if (!token) throw new Error(`Unknown token ${match[1]}`);
  return resolve(token);
}

type Rgb = [number, number, number];
const WHITE: Rgb = [255, 255, 255];

/** Reads a hex color or rgba(). A translucent color is composited over `backdrop`. */
function toRgb(value: string, backdrop: Rgb = WHITE): Rgb | null {
  const resolved = resolve(value).toLowerCase();
  if (KEYWORDS.has(resolved)) return null;
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([0-9.]+)\s*)?\)$/.exec(resolved);
  if (rgba) {
    const alpha = rgba[4] === undefined ? 1 : Number(rgba[4]);
    return [1, 2, 3].map((i) => Math.round(Number(rgba[i]) * alpha + backdrop[i - 1]! * (1 - alpha))) as Rgb;
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(resolved);
  if (!hex) throw new Error(`Color "${value}" is not a hex value or a known keyword`);
  const digits = hex[1]!.length === 3 ? hex[1]!.split('').map(c => c + c).join('') : hex[1]!;
  return [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function ratio(a: [number, number, number], b: [number, number, number]): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const background = (rule: Rule) => rule.declarations.get('background') ?? rule.declarations.get('background-color');
const surfacesOf = (names: string[]) => names.map(name => toRgb(`var(${name})`)!);
const BASE_SURFACES = surfacesOf(SHEETS[0]!.surfaces);

/** The rule a state rule (:hover, :focus, :disabled) refines. */
function baseRule(rule: Rule, rules: Rule[]): Rule | undefined {
  const base = rule.selector.replace(/:(hover|focus|focus-visible|active)(:not\([^)]*\))?/g, '').trim();
  return base === rule.selector ? undefined : rules.find(r => r.selector === base);
}

function componentSources(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    readdirSync(dir).forEach(name => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith('.tsx')) found.push(readFileSync(full, 'utf8'));
    });
  };
  walk(path.resolve(process.cwd(), 'source'));
  return found;
}

describe('stylesheet contrast', () => {
  it('reads the tokens and rules it needs', () => {
    expect(TOKENS.get('--ui-text')).toBeDefined();
    expect(TOKENS.get('--pf-text')).toBeDefined();
    expect(RULES.length).toBeGreaterThan(50);
  });

  it('gives every rule that sets a text color at least 4.5:1 against its background', () => {
    const failures: string[] = [];
    let checked = 0;
    RULES_BY_SHEET.forEach(sheet => {
      const surfacesForSheet = surfacesOf(sheet.surfaces);
      sheet.rules.forEach(rule => {
        const colorValue = rule.declarations.get('color');
        const bgValue = background(rule);
        const base = baseRule(rule, sheet.rules);
        const textValue = colorValue ?? (bgValue ? base?.declarations.get('color') : undefined);
        if (!textValue) return;
        const text = toRgb(textValue);
        if (!text) return;
        const own = bgValue ? toRgb(bgValue, surfacesForSheet[0]) : null;
        (own ? [own] : surfacesForSheet).forEach(surface => {
          checked += 1;
          const value = ratio(text, surface);
          if (value < TEXT_RATIO) failures.push(`${rule.selector}: ${textValue} on ${bgValue ?? 'page surface'} is ${round(value)}:1`);
        });
      });
    });
    expect(checked).toBeGreaterThan(30);
    expect(failures).toEqual([]);
  });

  it('defines every custom property that a stylesheet or a component uses', () => {
    const sources = [...SHEETS.map(sheet => read(sheet.file)), ...componentSources()];
    const used = new Set(sources.flatMap(text => Array.from(text.matchAll(/var\((--[a-z0-9-]+)/g)).map(match => match[1]!)));
    const undefinedTokens = Array.from(used).filter(name => !TOKENS.has(name));
    expect(undefinedTokens).toEqual([]);
  });

  it('gives text colors that components set inline at least 4.5:1 on the surfaces they sit on', () => {
    const inlineText = ['--color-text', '--color-text-muted', '--color-success', '--color-warning'];
    const inlineSurfaces = ['--color-surface', '--color-surface-sunken'];
    const failures: string[] = [];
    inlineText.forEach(textToken => {
      inlineSurfaces.forEach(surfaceToken => {
        const value = ratio(toRgb(`var(${textToken})`)!, toRgb(`var(${surfaceToken})`)!);
        if (value < TEXT_RATIO) failures.push(`${textToken} on ${surfaceToken} is ${round(value)}:1`);
      });
    });
    expect(failures).toEqual([]);
  });

  it('gives input borders and the focus outline at least 3:1 against the surfaces they sit on', () => {
    const failures: string[] = [];
    const border = toRgb('var(--ui-border-strong)')!;
    const focus = toRgb('var(--ui-focus)')!;
    BASE_SURFACES.forEach(surface => {
      if (ratio(border, surface) < NON_TEXT_RATIO) failures.push(`input border on ${surface}`);
      if (ratio(focus, surface) < NON_TEXT_RATIO) failures.push(`focus outline on ${surface}`);
    });
    expect(failures).toEqual([]);
  });

  it('uses the strong border token on form controls', () => {
    const control = RULES_BY_SHEET[0]!.rules.find(rule => rule.selector === '.ui-input');
    expect(control?.declarations.get('border')).toContain('var(--ui-border-strong)');
  });

  it('keeps a visible focus outline of at least 2px', () => {
    const focusRules = RULES.filter(rule => /:focus(-visible)?/.test(rule.selector) && rule.declarations.has('outline'));
    expect(focusRules.length).toBeGreaterThan(0);
    focusRules.forEach(rule => {
      const width = /(\d+)px/.exec(rule.declarations.get('outline')!);
      expect(Number(width?.[1] ?? 0), rule.selector).toBeGreaterThanOrEqual(2);
    });
  });

  it('computes known ratios correctly', () => {
    expect(round(ratio([0, 0, 0], [255, 255, 255]))).toBe(21);
    expect(round(ratio([119, 119, 119], [255, 255, 255]))).toBe(4.48);
  });
});
