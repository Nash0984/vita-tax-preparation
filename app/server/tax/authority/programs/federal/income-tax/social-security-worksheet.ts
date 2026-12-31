/**
 * IRS Form 1040 Social Security Benefits Worksheet (lines 6a and 6b).
 *
 * Statutory authority: 26 U.S.C. § 86 (unindexed base and adjusted base amounts).
 *   - Married filing jointly: base $32,000, adjusted base $44,000.
 *   - Single, Head of household, or MFS living apart all year: base $25,000, adjusted base $34,000.
 *   - Married filing separately living with spouse at any time: base $0, adjusted base $0
 *     (up to 85% of benefits taxable immediately under § 86(c)(1)(C)).
 */

export type SocialSecurityFilingStatus =
  | 'single'
  | 'married_joint'
  | 'married_separate'
  | 'head_of_household';

export interface SocialSecurityWorksheetInput {
  filingStatus: SocialSecurityFilingStatus;
  /** Form SSA-1099 Box 5 net benefits (whole dollars, >= 0). */
  grossBenefitsDollars: number;
  /** Other income included on Form 1040 lines 1z–5b, 7, 8 (whole dollars, >= 0). */
  otherIncomeBeforeSocialSecurityDollars: number;
  /** Form 1040 line 2a tax-exempt interest (whole dollars, >= 0). */
  taxExemptInterestDollars?: number;
  /** Qualifying Schedule 1 adjustments allowed before § 86 (whole dollars, >= 0). */
  adjustmentsBeforeSocialSecurityDollars?: number;
  /** True only when MFS spouses lived apart for the entire tax year. */
  livedApartAllYear?: boolean;
}

export interface SocialSecurityWorksheetResult {
  grossBenefitsDollars: number;
  provisionalIncomeDollars: number;
  taxableBenefitsDollars: number;
}

const roundDollars = (value: number): number =>
  Math.floor(Number((value + 0.5).toFixed(6)));

export function calculateTaxableSocialSecurity(
  input: SocialSecurityWorksheetInput,
): SocialSecurityWorksheetResult {
  const gross = Math.max(0, Math.floor(input.grossBenefitsDollars));
  if (gross === 0) {
    return {
      grossBenefitsDollars: 0,
      provisionalIncomeDollars: 0,
      taxableBenefitsDollars: 0,
    };
  }

  const otherIncome = Math.max(0, input.otherIncomeBeforeSocialSecurityDollars);
  const taxExempt = Math.max(0, input.taxExemptInterestDollars ?? 0);
  const adjustments = Math.max(0, input.adjustmentsBeforeSocialSecurityDollars ?? 0);

  const halfBenefits = gross * 0.5;
  const provisionalIncome = Math.max(0, otherIncome + taxExempt + halfBenefits - adjustments);
  const provisionalIncomeDollars = roundDollars(provisionalIncome);
  const maxTaxable85 = roundDollars(gross * 0.85);

  if (input.filingStatus === 'married_separate' && !input.livedApartAllYear) {
    return {
      grossBenefitsDollars: gross,
      provisionalIncomeDollars,
      taxableBenefitsDollars: Math.min(roundDollars(provisionalIncome * 0.85), maxTaxable85),
    };
  }

  const baseAmount = input.filingStatus === 'married_joint' ? 32_000 : 25_000;
  const adjustedBaseAmount = input.filingStatus === 'married_joint' ? 44_000 : 34_000;
  const maxFiftyPercentTier = adjustedBaseAmount - baseAmount;

  if (provisionalIncome <= baseAmount) {
    return {
      grossBenefitsDollars: gross,
      provisionalIncomeDollars,
      taxableBenefitsDollars: 0,
    };
  }

  const excessOverBase = provisionalIncome - baseAmount;
  const tier1 = Math.min(excessOverBase, maxFiftyPercentTier) * 0.5;
  const tier1Cap = Math.min(roundDollars(halfBenefits), roundDollars(maxFiftyPercentTier * 0.5));
  const amountFromTier1 = Math.min(roundDollars(tier1), tier1Cap);

  if (provisionalIncome <= adjustedBaseAmount) {
    return {
      grossBenefitsDollars: gross,
      provisionalIncomeDollars,
      taxableBenefitsDollars: Math.min(amountFromTier1, maxTaxable85),
    };
  }

  const tier2 = (provisionalIncome - adjustedBaseAmount) * 0.85;
  const taxable = Math.min(roundDollars(amountFromTier1 + tier2), maxTaxable85);

  return {
    grossBenefitsDollars: gross,
    provisionalIncomeDollars,
    taxableBenefitsDollars: taxable,
  };
}
