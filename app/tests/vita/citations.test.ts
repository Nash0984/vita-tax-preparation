import { describe, expect, it } from 'vitest';
import {
  CITATION_APPROVAL_STATUS,
  CITATION_SOURCES,
  CitationError,
  cited,
  citationsFor,
  formatCitation,
  SUPPORTED_JURISDICTIONS,
  type RuleId,
} from '../../server/vita/rules/citations';

const RULE_IDS: RuleId[] = [
  'income_tax',
  'standard_deduction',
  'eitc',
  'ctc',
  'education_credits',
  'self_employment',
  'state_tax_forgiveness',
];

describe('citation registry', () => {
  it('has unique ids and unique citation strings', () => {
    expect(new Set(CITATION_SOURCES.map((s) => s.id)).size).toBe(CITATION_SOURCES.length);
    expect(new Set(CITATION_SOURCES.map((s) => s.citation)).size).toBe(CITATION_SOURCES.length);
  });

  it('holds only federal, Maryland and Pennsylvania sources', () => {
    expect(new Set(CITATION_SOURCES.map((s) => s.jurisdictionCode))).toEqual(new Set(['US', 'MD', 'PA']));
  });

  it('carries no quoted statute text or dollar amounts that can go stale', () => {
    expect(JSON.stringify(CITATION_SOURCES)).not.toMatch(/\$\d/);
    expect(CITATION_SOURCES.every((s) => !('fullText' in s))).toBe(true);
  });

  it('gives every source a title, an https URL, and a verifiedAt date', () => {
    for (const s of CITATION_SOURCES) {
      expect(s.title.length).toBeGreaterThan(3);
      expect(s.sourceUrl ?? '').toMatch(/^https:\/\//);
      expect(s.verifiedAt).toBe('2026-12-27');
      expect(s.sourceUrl ?? '').not.toMatch(/revenue\.pa\.gov|marylandtaxes\.gov|dsd\.maryland\.gov|USCODE-2023-title26\/html\//);
    }
  });
});

describe('citationsFor', () => {
  it.each(RULE_IDS)('every rule has federal citations: %s', (rule) => {
    const list = citationsFor(rule === 'state_tax_forgiveness' ? 'income_tax' : rule, 'US');
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((c) => c.jurisdictionCode === 'US')).toBe(true);
  });

  it('puts federal authority before state authority', () => {
    const list = citationsFor('eitc', 'MD');
    expect(list.map((c) => c.jurisdictionCode)).toEqual(['US', 'US', 'US', 'MD']);
    expect(list.at(-1)?.citation).toBe('MD Tax-General § 10-704');
  });

  it('adds Pennsylvania authority for income tax', () => {
    expect(citationsFor('income_tax', 'PA').map((c) => c.citation)).toContain('72 P.S. § 7302');
  });

  it('cites Pennsylvania tax forgiveness only with Pennsylvania authority', () => {
    expect(citationsFor('state_tax_forgiveness', 'PA').map((c) => c.citation)).toEqual([
      '72 P.S. § 7304',
      'PA-40 Instructions',
    ]);
  });

  it('returns federal citations for a rule a state does not add to', () => {
    const list = citationsFor('education_credits', 'MD');
    expect(list.every((c) => c.jurisdictionCode === 'US')).toBe(true);
  });

  it('marks every citation as verified', () => {
    expect(CITATION_APPROVAL_STATUS).toBe('verified');
    for (const rule of RULE_IDS.filter((r) => r !== 'state_tax_forgiveness')) {
      for (const c of citationsFor(rule, 'MD')) expect(c.approvalStatus).toBe('verified');
    }
  });

  it.each(['VA', 'UT', 'CA', '', 'us', 'XX'])('fails closed for jurisdiction %j', (j) => {
    expect(() => citationsFor('income_tax', j)).toThrow(CitationError);
    try {
      citationsFor('income_tax', j);
    } catch (e) {
      expect((e as CitationError).code).toBe('UNSUPPORTED_JURISDICTION');
    }
  });

  it('fails closed for a rule id that does not exist', () => {
    expect(() => citationsFor('made_up' as RuleId, 'US')).toThrow(/Unknown rule/);
  });

  it('fails closed for a state-only rule asked of the federal jurisdiction', () => {
    expect(() => citationsFor('state_tax_forgiveness', 'US')).toThrow(/no federal citations/);
  });

  it('fails closed for a state-only rule asked of the wrong state', () => {
    expect(() => citationsFor('state_tax_forgiveness', 'MD')).toThrow(CitationError);
  });

  it('supports exactly US, MD and PA', () => {
    expect([...SUPPORTED_JURISDICTIONS]).toEqual(['US', 'MD', 'PA']);
  });
});

describe('cited and formatCitation', () => {
  it('wraps a value with its rule and citations', () => {
    const r = cited('ctc', 'MD', 1234);
    expect(r).toMatchObject({ ruleId: 'ctc', jurisdictionCode: 'MD', value: 1234 });
    expect(r.citations.length).toBeGreaterThan(0);
  });

  it('refuses to wrap a value for an unsupported jurisdiction', () => {
    expect(() => cited('ctc', 'VA', 1)).toThrow(CitationError);
  });

  it('formats as "citation - title"', () => {
    expect(formatCitation({ citation: '26 U.S.C. § 32', title: 'Earned Income Tax Credit (EITC)' })).toBe(
      '26 U.S.C. § 32 - Earned Income Tax Credit (EITC)',
    );
  });
});
