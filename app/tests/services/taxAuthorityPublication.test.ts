import {describe, expect, it} from 'vitest';
import {
  assertTaxYearPublished,
  VITA_TAX_AUTHORITY_DIGEST,
  VITA_TAX_AUTHORITY_REVISION,
} from '../../server/tax/authority/publication';
import {
  getFederalIncomeTaxStandardDeduction,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';

describe('VITA tax authority publication', () => {
  it('selects the exact historical publication for replay', () => {
    expect(getFederalIncomeTaxStandardDeduction(2024, 'single')).not.toBe(
      getFederalIncomeTaxStandardDeduction(2025, 'single'),
    );
    expect(VITA_TAX_AUTHORITY_REVISION).toMatch(/^vita-tax-authority-/);
    expect(VITA_TAX_AUTHORITY_DIGEST).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it('fails closed when a current or historical tax year is not published', () => {
    expect(() => assertTaxYearPublished(2024)).not.toThrow();
    expect(() => assertTaxYearPublished(2025)).not.toThrow();
    expect(() => assertTaxYearPublished(2023)).toThrow(ManualReviewRequiredError);
    expect(() => assertTaxYearPublished(2026)).not.toThrow();
    expect(() => assertTaxYearPublished(2027)).toThrow(ManualReviewRequiredError);
  });
});
