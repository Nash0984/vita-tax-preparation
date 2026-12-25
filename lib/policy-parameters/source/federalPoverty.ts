/** Focused federalPoverty policy authority; public exports are preserved by index.ts. */
import {resolveFederalPolicyValue} from './parameterAuthority';
import {ManualReviewRequiredError} from './parameterModel';

export function getFederalPovertyLevel(
  householdSize: number,
  jurisdictionCode: string,
  asOfDate: string,
): number {
  if (!Number.isSafeInteger(householdSize) || householdSize < 1) {
    throw new RangeError('householdSize must be a positive integer.');
  }
  const guideline = getFederalPovertyGuideline(jurisdictionCode, asOfDate);
  if (householdSize <= guideline.baseAmounts.length) {
    return guideline.baseAmounts[householdSize - 1];
  }
  return (
    guideline.baseAmounts[7] +
    (householdSize - guideline.baseAmounts.length) * guideline.additionalPerson
  );
}

export function getFederalPovertyGuideline(
  jurisdictionCode: string,
  asOfDate: string,
): {baseAmounts: number[]; additionalPerson: number} {
  const guideline = resolveFederalPolicyValue<{
    baseAmounts: number[];
    additionalPerson: number;
  }>(
    {
      key: 'fpl.annual.household_guideline',
      jurisdictionCode,
      asOfDate,
    },
    'USD per household per year',
  );
  if (
    guideline.baseAmounts.length !== 8 ||
    !Number.isFinite(guideline.additionalPerson) ||
    guideline.baseAmounts.some(amount => !Number.isFinite(amount))
  ) {
    throw new ManualReviewRequiredError(
      {
        key: 'fpl.annual.household_guideline',
        jurisdictionCode,
        asOfDate,
      },
      'invalid',
    );
  }
  return guideline;
}
