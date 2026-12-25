import { describe, expect, it } from 'vitest';
import { ASK_WHEN_UNSURE, COUNSELOR_TOPICS } from '../../shared/counselorTopics';

describe('counselor topics', () => {
  it('has unique ids, a situation, questions and at least one reference each', () => {
    expect(new Set(COUNSELOR_TOPICS.map((t) => t.id)).size).toBe(COUNSELOR_TOPICS.length);
    for (const t of COUNSELOR_TOPICS) {
      expect(t.situation.length).toBeGreaterThan(20);
      expect(t.askTheTaxpayer.length).toBeGreaterThan(0);
      expect(t.references.length).toBeGreaterThan(0);
    }
  });

  it('points every reference at an https irs.gov page', () => {
    for (const t of COUNSELOR_TOPICS) {
      for (const r of t.references) {
        expect(r.url).toMatch(/^https:\/\/www\.irs\.gov\//);
        expect(r.title.length).toBeGreaterThan(5);
      }
    }
  });

  it('states no dollar amount, percentage or tax rule', () => {
    expect(JSON.stringify(COUNSELOR_TOPICS)).not.toMatch(/\$\d|\d+%|\bmust\b|\bqualifies\b|\beligible\b/i);
  });

  it('tells a volunteer to stop and ask a person, not to guess', () => {
    expect(ASK_WHEN_UNSURE).toMatch(/stop/i);
    expect(ASK_WHEN_UNSURE).toMatch(/site coordinator/i);
    expect(ASK_WHEN_UNSURE).toMatch(/do not guess/i);
  });
});
