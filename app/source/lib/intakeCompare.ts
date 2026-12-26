import { formatCurrency } from './format';

const FILING_STATUS_TEXT: Record<string, string> = {
  single: 'Single',
  married_joint: 'Married filing jointly',
  married_separate: 'Married filing separately',
  head_of_household: 'Head of household',
};

export interface IntakeFacts {
  primaryFirstName?: string | null;
  primaryLastName?: string | null;
  maritalStatusDec31?: string | null;
  metadata?: { dependents?: number; income?: { wages?: number; interest?: number; otherIncome?: number } } | null;
}

export interface ReturnFacts {
  filingStatus?: string | null;
  form1040Data?: Record<string, any> | null;
}

export interface CompareRow {
  label: string;
  atIntake: string;
  onReturn: string;
  /** null when the intake gave no value, so there is nothing to compare. */
  same: boolean | null;
}

const CENTS = 100;
const NOT_GIVEN = 'Not given';
const NOT_ENTERED = 'Not entered';

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const fullName = (first?: unknown, last?: unknown) => [first, last].filter((part) => typeof part === 'string' && part.trim() !== '').join(' ');
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The household facts the taxpayer gave at intake next to what the preparer entered on the return, for the
 * reviewer's checks (Pub 5838 5-3: names, filing status, dependents, income). The return stores cents.
 */
export function compareIntake(intake: IntakeFacts, ret: ReturnFacts): CompareRow[] {
  const data = ret.form1040Data ?? {};
  const rows: CompareRow[] = [];

  const intakeName = fullName(intake.primaryFirstName, intake.primaryLastName);
  const returnName = fullName(data.taxpayerInfo?.firstName, data.taxpayerInfo?.lastName);
  rows.push({
    label: 'Taxpayer name',
    atIntake: intakeName || NOT_GIVEN,
    onReturn: returnName || NOT_ENTERED,
    same: intakeName ? sameName(intakeName, returnName) : null,
  });

  const intakeStatus = intake.maritalStatusDec31 ?? '';
  const returnStatus = ret.filingStatus ?? '';
  rows.push({
    label: 'Filing status',
    atIntake: intakeStatus ? (FILING_STATUS_TEXT[intakeStatus] ?? intakeStatus) : NOT_GIVEN,
    onReturn: returnStatus ? (FILING_STATUS_TEXT[returnStatus] ?? returnStatus) : NOT_ENTERED,
    same: intakeStatus ? intakeStatus === returnStatus : null,
  });

  const intakeDependents = intake.metadata?.dependents;
  const returnDependents = Array.isArray(data.dependents) ? data.dependents.length : 0;
  rows.push({
    label: 'Dependents',
    atIntake: isNumber(intakeDependents) ? String(intakeDependents) : NOT_GIVEN,
    onReturn: String(returnDependents),
    same: isNumber(intakeDependents) ? intakeDependents === returnDependents : null,
  });

  const money: Array<[string, number | undefined, unknown]> = [
    ['Wages from W-2', intake.metadata?.income?.wages, data.income?.w2Income],
    ['Interest', intake.metadata?.income?.interest, data.income?.interest],
    ['Other taxable income', intake.metadata?.income?.otherIncome, data.income?.otherIncome],
  ];
  for (const [label, dollars, cents] of money) {
    const returnDollars = isNumber(cents) ? cents / CENTS : null;
    rows.push({
      label,
      atIntake: isNumber(dollars) ? formatCurrency(dollars) : NOT_GIVEN,
      onReturn: returnDollars === null ? NOT_ENTERED : formatCurrency(returnDollars),
      same: isNumber(dollars) ? returnDollars !== null && Math.abs(dollars - returnDollars) < 0.01 : null,
    });
  }
  return rows;
}
