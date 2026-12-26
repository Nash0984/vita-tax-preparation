import {describe, expect, it} from 'vitest';
import {
  getFederalIncomeTaxBrackets,
  getFederalIncomeTaxStandardDeduction,
  getSupportedFederalIncomeTaxYears,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';

describe('published federal tax-year parameters', () => {
  it('advertises only years with all required approved parameter families', () => {
    expect(getSupportedFederalIncomeTaxYears()).toEqual([2026, 2025, 2024]);
  });

  it('uses exact tax-year and filing-status records', () => {
    expect(getFederalIncomeTaxStandardDeduction(2024, 'single')).toBe(14600);
    expect(getFederalIncomeTaxStandardDeduction(2025, 'single')).toBe(15750);
    expect(getFederalIncomeTaxBrackets(2024, 'single')[0]).toEqual({
      upperLimit: 11600,
      rate: 0.1,
    });
    expect(getFederalIncomeTaxBrackets(2025, 'single')[0]).toEqual({
      upperLimit: 11925,
      rate: 0.1,
    });
  });

  it('does not turn a preserved historical source table into a runtime fallback', () => {
    expect(() => getFederalIncomeTaxBrackets(2020, 'single')).toThrow(
      ManualReviewRequiredError,
    );
    expect(() => getFederalIncomeTaxStandardDeduction(2023, 'single')).toThrow(
      ManualReviewRequiredError,
    );
  });
});
