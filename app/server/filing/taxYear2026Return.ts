/**
 * What a stored 2026 return needs that a 2025 return does not: each person's age for the
 * calculation, the form lines kept with the return, and the app's own review document.
 *
 * The IRS has not opened e-file for 2026 and publishes no production schema for it, so the
 * document the preparer attests to and the taxpayer practice signs is not an IRS file. It
 * says so in its first element, and readiness keeps the return out of the e-file queue.
 */
import { Builder } from 'xml2js';
import type { FederalTaxReturn } from '@shared/schema';
import {
  FORM_1040_LINES_2026,
  storedForm1040For2026,
  type StoredForm1040For2026,
} from '@shared/form1040For2026';
import type { Form1040Result2026 } from '../tax/authority/programs/federal/income-tax/form-1040-tax-year-2026';
import type { VITATaxInput } from '../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import type { AnswerSeal } from './clientAnswers';
import { record } from './returnDocumentData';

export const TAX_YEAR_2026 = 2026;
const SUPPORTED_FILING_STATUSES = new Set(['single', 'married_joint', 'married_separate', 'head_of_household']);
const CENTS = 100;

/** A 2026 return that cannot be figured yet, with words the preparer can act on. */
export class ReturnFactsMissingError extends Error {
  readonly code = 'RETURN_FACTS_MISSING';
}

function age(value: unknown, whose: string): number {
  const years = typeof value === 'number' ? value : value === undefined || value === null || value === '' ? NaN : Number(value);
  if (!Number.isInteger(years) || years < 0) {
    throw new ReturnFactsMissingError(`Enter the age of ${whose} at the end of 2026. Age decides the deductions and credits.`);
  }
  return years;
}

type Input2026 = Omit<VITATaxInput, 'marylandCounty' | 'marylandResidentMonths'>;

/** What the 2026 calculation reads, from the stored form data. Money stays in cents. */
export function inputFor2026(ret: Pick<FederalTaxReturn, 'filingStatus' | 'form1040Data'>): Input2026 {
  const data = record(ret.form1040Data);
  const taxpayer = record(data.taxpayerInfo);
  const spouse = record(data.spouseInfo);
  const income = record(data.income);
  if (!SUPPORTED_FILING_STATUSES.has(ret.filingStatus ?? 'single')) {
    throw new ReturnFactsMissingError(
      'This filing status is not supported for 2026 yet. Prepare the return by hand with the 2026 forms.',
    );
  }
  const joint = ret.filingStatus === 'married_joint';
  const dependents = Array.isArray(data.dependents) ? data.dependents.map(record) : [];
  const amount = (value: unknown) => Number(value ?? 0);
  const investmentIncome = amount(income.interest) + amount(income.dividends);
  return {
    filingStatus: (ret.filingStatus ?? 'single') as Input2026['filingStatus'],
    taxYear: TAX_YEAR_2026,
    wages: amount(income.w2Income ?? income.wages),
    otherIncome: investmentIncome + amount(income.otherIncome),
    investmentIncome,
    selfEmploymentIncome: income.selfEmploymentIncome ? amount(income.selfEmploymentIncome) : undefined,
    businessExpenses: income.businessExpenses ? amount(income.businessExpenses) : undefined,
    // The 2026 calculation counts children from their ages below. It does not read this number.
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

/** The form lines to keep with the return, and the four stored money columns in cents. */
export function figuresToStoreFor2026(result: Form1040Result2026) {
  const { lines, schedule3A, refundOrOwed, checks } = result;
  const stored: StoredForm1040For2026 = {
    taxYear: TAX_YEAR_2026,
    lines: Object.fromEntries(
      FORM_1040_LINES_2026.map(({ key }) => [key, lines[key]]),
    ) as StoredForm1040For2026['lines'],
    schedule3A: {
      formStatus: schedule3A.formStatus,
      ruleInForce: schedule3A.ruleInForce,
      refundedPart: schedule3A.line6,
      answerNeeded: schedule3A.answerNeeded,
    },
    refundOrOwed,
    checks,
  };
  return {
    stored,
    columns: {
      adjustedGrossIncome: lines.line11a * CENTS,
      taxableIncome: lines.line15 * CENTS,
      totalTax: lines.line24a * CENTS,
      // Unknown until the filer answers Schedule 3-A. No guess is stored.
      refundAmount: lines.line34 === null ? null : lines.line34 * CENTS,
    },
  };
}

const personForDocument = (person: Record<string, unknown>) => ({
  FirstName: String(person.firstName ?? ''),
  LastName: String(person.lastName ?? ''),
  SSN: String(person.ssn ?? ''),
  Age: String(person.age ?? ''),
});

/** The app's own copy of a 2026 return for attestation, review and practice signing. */
export function reviewDocumentFor2026(
  ret: Pick<FederalTaxReturn, 'id' | 'filingStatus' | 'form1040Data'>,
  clientAnswerSeals: readonly AnswerSeal[],
): string {
  const data = record(ret.form1040Data);
  const stored = storedForm1040For2026(data);
  if (!stored) throw new Error('Calculate the return first. A 2026 return needs its form lines.');
  const address = record(data.address);
  const dependents = Array.isArray(data.dependents) ? data.dependents.map(record) : [];
  return new Builder({ xmldec: { version: '1.0', encoding: 'UTF-8' } }).buildObject({
    ReturnReviewDocument: {
      $: { taxYear: String(TAX_YEAR_2026), forFiling: 'false' },
      Notice: 'This is a review copy made by the app. It is not an IRS file and it cannot be sent to the IRS.',
      ReturnId: ret.id,
      FilingStatus: ret.filingStatus ?? 'single',
      Taxpayer: personForDocument(record(data.taxpayerInfo)),
      ...(ret.filingStatus === 'married_joint' ? { Spouse: personForDocument(record(data.spouseInfo)) } : {}),
      Address: {
        Street: String(address.street ?? ''),
        City: String(address.city ?? ''),
        State: String(address.state ?? ''),
        ZipCode: String(address.zipCode ?? ''),
      },
      ...(dependents.length > 0
        ? { Dependents: { Dependent: dependents.map(d => ({ ...personForDocument(d), Relationship: String(d.relationship ?? '') })) } }
        : {}),
      Form1040: {
        Line: FORM_1040_LINES_2026.map(({ key, line, label }) => ({
          $: { number: line, label },
          _: stored.lines[key] === null ? 'Waits for Schedule 3-A' : String(stored.lines[key]),
        })),
      },
      Schedule3A: {
        FormStatus: 'IRS draft created 6/24/26',
        RuleInForce: String(stored.schedule3A.ruleInForce),
        RefundedPart: String(stored.schedule3A.refundedPart),
      },
      ...(clientAnswerSeals.length > 0
        ? {
            // Shows that each person answered, and when. The answers themselves are never in this copy.
            ClientAnswers: {
              Answered: clientAnswerSeals.map(({ role, answeredAt, seal }) => ({ $: { by: role, at: answeredAt, seal } })),
            },
          }
        : {}),
    },
  });
}
