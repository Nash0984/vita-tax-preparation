import { describe, expect, it } from 'vitest';
import { COUNSELOR_TOPICS } from '../../shared/counselorTopics';
import { needsRecheck, REFUNDED_CREDIT_RULE, ruleNoticeFor } from '../../shared/refundedCreditRule';

const points = REFUNDED_CREDIT_RULE.sections.flatMap((s) => s.points);
const all = points.map((p) => p.text).join(' ');

describe('2026 rule on refunded credits', () => {
  it('belongs to a counselor topic that says 2026 only', () => {
    const topic = COUNSELOR_TOPICS.find((t) => ruleNoticeFor(t.id) === REFUNDED_CREDIT_RULE);
    expect(topic?.title).toContain('2026 returns only');
    expect(REFUNDED_CREDIT_RULE.appliesNote).toContain('does not apply to 2025 returns');
  });

  it('gives an official or court-record source for every statement about the rule, the form and each case', () => {
    const hosts = ['www.govinfo.gov', 'www.irs.gov', 'www.courtlistener.com'];
    for (const p of points) if (p.source) expect(hosts).toContain(new URL(p.source.url).host);
    for (const title of ['What the rule says', 'Status of the form']) {
      const section = REFUNDED_CREDIT_RULE.sections.find((s) => s.title === title);
      expect(section?.points.every((p) => p.source), title).toBe(true);
    }
    for (const p of points.filter((x) => / v\. /.test(x.text))) expect(p.source).toBeDefined();
  });

  it('covers one spouse, the refunded part, who declares, and the draft form', () => {
    expect(all).toContain('one spouse');
    expect(all).toContain('Only the refunded part is affected');
    expect(all).toContain('The taxpayer makes the declaration');
    expect(all).toContain('Do not file a draft form');
    expect(all).toContain('1:26-cv-04508');
    expect(all).toContain('1:26-cv-15634');
  });

  it('uses real dates, and is due for a new check the day after recheckOn', () => {
    const { checkedOn, recheckOn } = REFUNDED_CREDIT_RULE;
    for (const d of [checkedOn, recheckOn]) expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d);
    expect(recheckOn > checkedOn).toBe(true);
    const notice = { ...REFUNDED_CREDIT_RULE, recheckOn: '2027-01-06' };
    expect(needsRecheck(notice, new Date('2027-01-06T23:59:59Z'))).toBe(false);
    expect(needsRecheck(notice, new Date('2027-01-07T00:00:00Z'))).toBe(true);
  });

  it('uses plain ASCII punctuation', () => {
    expect(JSON.stringify(REFUNDED_CREDIT_RULE)).not.toMatch(/[^\x20-\x7e]/);
  });
});
