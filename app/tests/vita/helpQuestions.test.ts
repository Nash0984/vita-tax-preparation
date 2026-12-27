import { describe, expect, it } from 'vitest';
import { calculateReadability } from '../../source/lib/accessibility/readabilityScorer';
import { COMMON_QUESTIONS, searchHelpQuestions } from '../../shared/helpQuestions';

const answer = (id: string) => COMMON_QUESTIONS.find((q) => q.id === id)?.summary ?? '';

describe('help answers', () => {
  it('has one id per question', () => {
    expect(new Set(COMMON_QUESTIONS.map((q) => q.id)).size).toBe(COMMON_QUESTIONS.length);
  });

  it.each(COMMON_QUESTIONS.map((q) => [q.id, q.summary]))('%s reads at grade 8 or below', (_id, summary) => {
    expect(calculateReadability(summary).fleschKincaidGrade).toBeLessThanOrEqual(8);
  });

  it.each(['refund-time', 'refund-hold'])('%s names both credits, mid-February and the whole refund', (id) => {
    expect(answer(id)).toContain('Earned Income Tax Credit');
    expect(answer(id)).toContain('Additional Child Tax Credit');
    expect(answer(id)).toContain('mid-February');
    expect(answer(id)).toContain('whole refund');
  });

  it('never states the 21-day time without the credit hold beside it', () => {
    for (const q of COMMON_QUESTIONS.filter((x) => /21 days|3 weeks|three weeks/i.test(x.summary))) {
      expect(q.summary, q.id).toContain('mid-February');
    }
  });

  it.each(['earned income tax credit', 'EITC refund', 'ACTC hold', 'refund held February'])(
    'finds the hold for "%s"',
    (query) => {
      expect(searchHelpQuestions(query).slice(0, 2).map((q) => q.id)).toContain('refund-hold');
    },
  );

  it('still answers a plain refund question with the refund time first', () => {
    expect(searchHelpQuestions('When will I get my refund?')[0]?.id).toBe('refund-time');
  });

  it('keeps all 15 sourced answers searchable by plain keywords', () => {
    expect(COMMON_QUESTIONS.length).toBe(15);
    expect(searchHelpQuestions('file 2025 threshold')[0]?.id).toBe('who-must-file');
    expect(searchHelpQuestions('direct deposit bank routing')[0]?.id).toBe('direct-deposit');
    expect(searchHelpQuestions('fix mistake 1040-X')[0]?.id).toBe('amend-return');
    expect(searchHelpQuestions('Schedule SP Pennsylvania')[0]?.id).toBe('pa-tax-forgiveness');
    expect(searchHelpQuestions('Maryland county')[0]?.id).toBe('md-local-tax-and-credit');
    expect(searchHelpQuestions('college 1098-T')[0]?.id).toBe('education-credits');
    expect(searchHelpQuestions('photo ID ITIN check')[0]?.id).toBe('id-check');
    expect(searchHelpQuestions('filing status married')[0]?.id).toBe('filing-status');
  });
});
