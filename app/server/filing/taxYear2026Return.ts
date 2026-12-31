/**
 * What a stored 2026 return needs that a 2025 return does not: its own form lines, with
 * Schedule 3-A, and the app's own review document.
 *
 * The IRS has not opened e-file for 2026 and publishes no production schema for it, so the
 * document the preparer attests to and the taxpayer signs for review is not an IRS file. It
 * says so in its first element, and readiness keeps the return out of the e-file queue.
 */
import { Builder } from 'xml2js';
import type { FederalTaxReturn } from '@shared/schema';
import {
  FORM_1040_LINES_2026,
  storedForm1040For2026,
  type StoredForm1040For2026,
} from '@shared/form1040For2026';
import type { Form1040Result2026 } from '../tax/authority/programs/federal/income-tax/form-1040-line-by-line';
import type { AnswerSeal } from './clientAnswers';
import { record } from './returnDocumentData';

export const TAX_YEAR_2026 = 2026;
const CENTS = 100;

/** The form lines to keep with the return, and the four stored money columns in cents. */
export function figuresToStoreFor2026(result: Form1040Result2026) {
  const { lines, schedule3A, refundOrOwed, checks, socialSecurity, premiumTaxCredit } = result;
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
    taxableSocialSecurity: socialSecurity?.taxableBenefits ?? 0,
    premiumTaxCredit: premiumTaxCredit?.netPtcDollars ?? 0,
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

/** The app's own copy of a 2026 return for attestation, review and signature review. */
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
