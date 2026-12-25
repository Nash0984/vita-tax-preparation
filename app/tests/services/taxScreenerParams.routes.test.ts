import { describe, expect, it } from 'vitest';
import { TaxScreenerQuerySchema } from '../../server/tax/taxScreenerParams.routes';

describe('VITA tax-screener runtime route contract', () => {
  it('requires a tax year and normalizes the jurisdiction', () => {
    expect(
      TaxScreenerQuerySchema.safeParse({
        taxYear: '2024',
        jurisdictionCode: 'md',
      }).data,
    ).toMatchObject({ taxYear: 2024, jurisdictionCode: 'MD' });
    expect(TaxScreenerQuerySchema.safeParse({}).success).toBe(false);
  });

  it('does not accept caller-supplied authority values', () => {
    expect(
      TaxScreenerQuerySchema.safeParse({
        taxYear: '2024',
        fplBySize: { 1: 1 },
      }).success,
    ).toBe(false);
  });
});