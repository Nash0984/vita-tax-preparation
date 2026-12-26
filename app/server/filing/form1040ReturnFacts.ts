/**
 * What the 2025 and 2026 calculations read from a stored return. Money stays in cents.
 * Age decides the deductions and the credits, so a return without every age is refused.
 */
import type { FederalTaxReturn } from '@shared/schema';
import type { Form1040LineYear } from '../tax/authority/programs/federal/income-tax/form-1040-line-by-line';
import type { VITATaxInput } from '../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { record } from './returnDocumentData';

const SUPPORTED_FILING_STATUSES = new Set(['single', 'married_joint', 'married_separate', 'head_of_household']);

/** A return that cannot be figured yet, with words the preparer can act on. */
export class ReturnFactsMissingError extends Error {
  readonly code = 'RETURN_FACTS_MISSING';
}

type FederalInput = Omit<VITATaxInput, 'marylandCounty' | 'marylandResidentMonths'>;

export function form1040ReturnFacts(
  ret: Pick<FederalTaxReturn, 'filingStatus' | 'form1040Data'>,
  taxYear: Form1040LineYear,
): FederalInput {
  const age = (value: unknown, whose: string): number => {
    const years = typeof value === 'number' ? value : value === undefined || value === null || value === '' ? NaN : Number(value);
    if (!Number.isInteger(years) || years < 0) {
      throw new ReturnFactsMissingError(`Enter the age of ${whose} at the end of ${taxYear}. Age decides the deductions and credits.`);
    }
    return years;
  };
  const data = record(ret.form1040Data);
  const taxpayer = record(data.taxpayerInfo);
  const spouse = record(data.spouseInfo);
  const income = record(data.income);
  if (!SUPPORTED_FILING_STATUSES.has(ret.filingStatus ?? 'single')) {
    throw new ReturnFactsMissingError(
      `This filing status is not supported for ${taxYear} yet. Prepare the return by hand with the ${taxYear} forms.`,
    );
  }
  if (!Array.isArray(data.dependents) && Number(data.dependents ?? 0) > 0) {
    throw new ReturnFactsMissingError('Enter each dependent with an age. A count alone is not enough to figure the credits.');
  }
  const joint = ret.filingStatus === 'married_joint';
  const dependents = Array.isArray(data.dependents) ? data.dependents.map(record) : [];
  const amount = (value: unknown) => Number(value ?? 0);
  const investmentIncome = amount(income.interest) + amount(income.dividends);
  return {
    filingStatus: (ret.filingStatus ?? 'single') as FederalInput['filingStatus'],
    taxYear,
    wages: amount(income.w2Income ?? income.wages),
    otherIncome: investmentIncome + amount(income.otherIncome),
    investmentIncome,
    selfEmploymentIncome: income.selfEmploymentIncome ? amount(income.selfEmploymentIncome) : undefined,
    businessExpenses: income.businessExpenses ? amount(income.businessExpenses) : undefined,
    // The calculation counts children from their ages below. It does not read this number.
    numberOfQualifyingChildren: dependents.length,
    taxpayerAge: age(taxpayer.age, 'the taxpayer'),
    taxpayerIsBlind: Boolean(taxpayer.isBlind),
    ...(joint ? { spouseAge: age(spouse.age, 'the spouse'), spouseIsBlind: Boolean(spouse.isBlind) } : {}),
    dependents: dependents.length,
    dependentDetails: dependents.map((dependent, index) => ({
      age: age(dependent.age, `dependent ${index + 1}`),
      relationship: String(dependent.relationship ?? '').toLowerCase().includes('child') ? 'child' : 'other_dependent',
      fullTimeStudent: Boolean(dependent.fullTimeStudent),
      permanentlyDisabled: Boolean(dependent.permanentlyDisabled),
    })),
    federalWithholding: amount(income.federalWithholding),
  };
}
