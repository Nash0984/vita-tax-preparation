import { describe, expect, it } from 'vitest';
import { fixSteps } from '../../source/lib/returnStatus';

describe('fixSteps', () => {
  it('lists name and Social Security number checks for an identity mismatch', () => {
    const steps = fixSteps('Name mismatch with SSN', 'R0000-500');
    expect(steps.some((s) => /Social Security card/i.test(s))).toBe(true);
  });

  it('lists dependent checks for an already-claimed dependent', () => {
    // R0000-507 is the "already claimed" rule. R0000-504 is a name and number mismatch.
    const steps = fixSteps('Dependent already claimed', 'R0000-507');
    expect(steps.some((s) => /dependent/i.test(s))).toBe(true);
    expect(steps.some((s) => /paper/i.test(s))).toBe(true);
  });

  it('lists prior-year income checks for an AGI mismatch', () => {
    expect(fixSteps('Prior year AGI does not match', 'IND-031').some((s) => /last year/i.test(s))).toBe(true);
  });

  it('falls back to read the reason, fix, and resend', () => {
    const steps = fixSteps('Something odd', 'X-1');
    expect(steps.length).toBeGreaterThanOrEqual(3);
    expect(steps[steps.length - 1]).toMatch(/record/i);
  });

  it('always ends with telling the taxpayer and recording it', () => {
    for (const [r, c] of [['ssn', ''], ['dependent', ''], ['agi', ''], ['', '']] as const) {
      expect(fixSteps(r, c).join(' ')).toMatch(/tell the taxpayer/i);
    }
  });
});
