import { describe, expect, it } from 'vitest';
import { getSupportedFederalIncomeTaxYears } from '@workspace/policy-parameters';
import { PREPARED_TAX_YEARS, defaultTaxYear, eFileIsOpenFor, isPreparedTaxYear, taxYearNotice } from '../../shared/taxYears';
import { toIntakePayload, EMPTY_ANSWERS } from '../../shared/intakeInterview';

describe('tax years the app prepares', () => {
  it('offers only years whose federal amounts are all in place', () => {
    PREPARED_TAX_YEARS.forEach(year => expect(getSupportedFederalIncomeTaxYears()).toContain(year));
    expect(isPreparedTaxYear(2026)).toBe(true);
    expect(isPreparedTaxYear(2027)).toBe(false);
  });

  it('keeps 2026 out of e-file and says what it waits on, and leaves 2025 alone', () => {
    expect(eFileIsOpenFor(2026)).toBe(false);
    expect(taxYearNotice(2026)!.waitsOn.join(' ')).toMatch(/Schedule 3-A.*draft.*instructions.*draft.*e-file/);
    expect(eFileIsOpenFor(2025)).toBe(true);
    expect(taxYearNotice(2025)).toBeNull();
  });

  it('uses last year when nobody picked one', () => {
    expect(defaultTaxYear(new Date('2026-12-26T12:00:00Z'))).toBe(2025);
    expect(defaultTaxYear(new Date('2027-01-02T12:00:00Z'))).toBe(2026);
    expect(toIntakePayload(EMPTY_ANSWERS)).not.toHaveProperty('taxYear');
    expect(toIntakePayload({ ...EMPTY_ANSWERS, taxYear: '2026' }).taxYear).toBe(2026);
  });
});
