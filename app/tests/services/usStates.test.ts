import { describe, expect, it } from 'vitest';
import { US_STATES, isUsStateCode } from '../../shared/usStates';

describe('US state codes', () => {
  it('lists the 50 states, DC and the territories once each, as 2 capital letters', () => {
    const codes = US_STATES.map(s => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{2}$/);
    for (const code of ['MD', 'PA', 'OH', 'VA', 'DE', 'DC', 'CA', 'NY', 'AK', 'HI', 'PR']) expect(codes).toContain(code);
    expect(US_STATES.filter(s => !['DC', 'PR', 'VI', 'GU', 'AS', 'MP'].includes(s.code))).toHaveLength(50);
    expect(US_STATES.find(s => s.code === 'MD')?.name).toBe('Maryland');
  });

  it('accepts a code in any case with spaces around it, and nothing else', () => {
    expect(isUsStateCode('PA')).toBe(true);
    expect(isUsStateCode(' md ')).toBe(true);
    for (const bad of ['Maryland', 'Pennsylvania', 'ZZ', 'M', 'MDX', '', '  ', null, undefined, 12]) expect(isUsStateCode(bad as never)).toBe(false);
  });
});
