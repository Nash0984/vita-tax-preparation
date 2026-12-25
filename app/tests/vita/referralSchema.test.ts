import { describe, expect, it } from 'vitest';
import { ReferralRequestSchema } from '../../server/integrations/ieeBenefitScreeningReferral.routes';

const base = { intakeSessionId: 'sess-1', householdSize: 2 };
const adults = (n: number) => Array.from({ length: n }, () => ({ age: 30 }));

describe('ReferralRequestSchema adults', () => {
  it('accepts up to 50 adults', () => {
    expect(ReferralRequestSchema.safeParse({ ...base, adults: adults(50) }).success).toBe(true);
  });

  it('refuses 51 adults and a very large array', () => {
    expect(ReferralRequestSchema.safeParse({ ...base, adults: adults(51) }).success).toBe(false);
    const huge = ReferralRequestSchema.safeParse({ ...base, adults: Array.from({ length: 200_000 }, () => ({ age: 'x' })) });
    expect(huge.success).toBe(false);
  });
});
