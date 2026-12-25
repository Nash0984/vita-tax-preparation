/** Focused federalIncomeTax policy authority; public exports are preserved by index.ts. */
import {z} from 'zod';
import {
  ManualReviewRequiredError,
  federalIncomeTaxFilingRequirementValueSchema,
} from './parameterModel';
import {
  getIncomeTaxPolicyValue,
  incomeTaxPolicyDocument,
} from './parameterAuthority';

export type FederalIncomeTaxFilingRequirementThresholds = z.infer<
  typeof federalIncomeTaxFilingRequirementValueSchema
>;

export interface FederalIncomeTaxFilingRequirements {
  taxYear: number;
  thresholds: FederalIncomeTaxFilingRequirementThresholds;
  citation: string;
  sourceUrl: string;
}

export interface IncomeTaxBracketParameter {
  upperLimit: number | null;
  rate: number;
}

export function getFederalIncomeTaxBrackets(
  taxYear: number,
  filingStatus: string,
): IncomeTaxBracketParameter[] {
  const tables = getIncomeTaxPolicyValue<
    Record<string, IncomeTaxBracketParameter[]>
  >(
    `federal.income_tax.brackets.${taxYear}`,
    'US',
    taxYear,
    'USD taxable income and marginal rate',
  );
  const brackets = tables[filingStatus];
  if (
    !Array.isArray(brackets) ||
    brackets.length === 0 ||
    brackets.some(
      (bracket, index) =>
        !Number.isFinite(bracket.rate) ||
        bracket.rate < 0 ||
        bracket.rate > 1 ||
        (bracket.upperLimit !== null &&
          (!Number.isFinite(bracket.upperLimit) ||
            bracket.upperLimit <= 0 ||
            (index > 0 &&
              bracket.upperLimit <=
                (brackets[index - 1]?.upperLimit ?? Infinity)))),
    ) ||
    brackets.at(-1)?.upperLimit !== null
  ) {
    throw new ManualReviewRequiredError(
      {
        key: `federal.income_tax.brackets.${taxYear}`,
        jurisdictionCode: 'US',
        asOfDate: `${taxYear}-12-31`,
      },
      'invalid',
    );
  }
  return brackets;
}

export function getFederalIncomeTaxStandardDeduction(
  taxYear: number,
  filingStatus: string,
): number {
  const deductions = getIncomeTaxPolicyValue<Record<string, number>>(
    `federal.income_tax.standard_deduction.${taxYear}`,
    'US',
    taxYear,
    'USD per tax year and filing status',
  );
  const value = deductions[filingStatus];
  if (!Number.isFinite(value) || value < 0) {
    throw new ManualReviewRequiredError(
      {
        key: `federal.income_tax.standard_deduction.${taxYear}`,
        jurisdictionCode: 'US',
        asOfDate: `${taxYear}-12-31`,
      },
      'invalid',
    );
  }
  return value;
}

export function getFederalIncomeTaxFilingRequirements(
  taxYear: number,
): FederalIncomeTaxFilingRequirements {
  const lookup = {
    key: `federal.income_tax.filing_requirements.${taxYear}`,
    jurisdictionCode: 'US',
    asOfDate:
      Number.isSafeInteger(taxYear) && taxYear > 0
        ? `${taxYear}-12-31`
        : 'invalid',
  };
  if (!Number.isSafeInteger(taxYear) || taxYear < 1) {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }

  const matches = (incomeTaxPolicyDocument.taxYearParameters ?? []).filter(
    parameter =>
      parameter.taxYear === taxYear &&
      parameter.jurisdictionCode === 'US' &&
      parameter.status === 'approved',
  );
  if (matches.length !== 1) {
    throw new ManualReviewRequiredError(
      lookup,
      matches.length === 0 ? 'missing' : 'ambiguous',
    );
  }

  const parameter = matches[0];
  return {
    taxYear: parameter.taxYear,
    thresholds: structuredClone(parameter.value),
    citation: parameter.citation,
    sourceUrl: parameter.sourceUrl,
  };
}

export interface FederalAmtParameters {
  exemptionAmount: number;
  rateThreshold: number;
}

export function getFederalAmtParameters(
  taxYear: number,
  filingStatus: string,
): FederalAmtParameters {
  const key = `federal.income_tax.amt.${taxYear}`;
  const values = getIncomeTaxPolicyValue<Record<string, FederalAmtParameters>>(
    key,
    'US',
    taxYear,
    'USD per tax year and filing status',
  );
  const value = values[filingStatus];
  if (
    !value ||
    !Number.isFinite(value.exemptionAmount) ||
    value.exemptionAmount < 0 ||
    !Number.isFinite(value.rateThreshold) ||
    value.rateThreshold <= 0
  ) {
    throw new ManualReviewRequiredError(
      {
        key,
        jurisdictionCode: 'US',
        asOfDate: `${taxYear}-12-31`,
      },
      'invalid',
    );
  }
  return {...value};
}
