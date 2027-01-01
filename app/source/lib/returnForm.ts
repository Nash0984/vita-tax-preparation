import { isUsStateCode } from '@shared/usStates';
/**
 * The preparer's return form. Stored returns hold money in cents, so the form takes dollars and
 * converts. Everything here is plain functions so the rules can be tested without a screen.
 */

export interface PersonForm {
  firstName: string;
  lastName: string;
  ssn: string;
  age: string;
}

export interface FilerForm extends PersonForm {
  isBlind: boolean;
}

export interface DependentForm extends PersonForm {
  relationship: string;
  fullTimeStudent: boolean;
  permanentlyDisabled: boolean;
}

export interface AddressForm {
  street: string;
  city: string;
  state: string;
  zipCode: string;
  county: string;
}

export interface W2EntryForm {
  employerName: string;
  wages: string;
  federalWithholding: string;
  stateCode: string;
  stateWages: string;
  stateWithholding: string;
  localWages: string;
  localWithholding: string;
}

export interface SourceDocumentsForm {
  w2s: W2EntryForm[];
  interest1099Int: string;
  dividends1099Div: string;
  retirement1099R: string;
  ssa1099: string;
  unemployment1099G: string;
  nec1099Nec: string;
  tuition1098T: string;
  childCare2441: string;
  educatorExpenses?: string;
  hsaCoverageType?: 'none' | 'self_only' | 'family';
  hsaContributions?: string;
  employerHsaContributions?: string;
  iraDeduction: string;
  studentLoanInterest: string;
  acaEnrollmentPremium?: string;
  acaSlcspPremium?: string;
  acaAdvancePtc?: string;
}

export interface RefundAllocationForm {
  routingNumber: string;
  accountType: 'checking' | 'savings';
  accountNumber: string;
  amountDollars: string;
}

export interface DirectDepositForm {
  mode: 'check' | 'single' | 'split_8888';
  routingNumber: string;
  accountType: 'checking' | 'savings';
  accountNumber: string;
  allocations: RefundAllocationForm[];
}

export interface ReturnForm {
  taxpayer: FilerForm;
  spouse: FilerForm;
  address: AddressForm;
  wages: string;
  federalWithholding: string;
  interest: string;
  otherIncome: string;
  sourceDocuments?: SourceDocumentsForm;
  directDeposit?: DirectDepositForm;
  dependents: DependentForm[];
}

export interface Prefill {
  taxpayer?: { ssn?: string; age?: number; isBlind?: boolean };
  spouse?: { firstName?: string; lastName?: string; ssn?: string; age?: number; isBlind?: boolean } | null;
  dependents?: Array<{
    firstName: string;
    lastName: string;
    ssn: string;
    age: number;
    relationship: string;
    fullTimeStudent?: boolean;
    permanentlyDisabled?: boolean;
  }>;
  address?: { street?: string; city?: string; state?: string; zipCode?: string; county?: string };
}

export interface IntakeRow {
  primaryFirstName: string | null;
  primaryLastName: string | null;
  filingStatus: string | null;
  state: string | null;
  income: { wages: number; interest: number; otherIncome: number };
  prefill: Prefill | null;
}

const SSN_PATTERN = /^\d{3}-\d{2}-\d{4}$/;
const ZIP_PATTERN = /^\d{5}$/;
const STATE_PATTERN = /^[A-Z]{2}$/;
const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;
const ROUTING_PATTERN = /^(0[1-9]|1[0-2]|2[1-9]|3[0-2])\d{7}$/;
const ACCOUNT_PATTERN = /^[A-Za-z0-9]{1,17}$/;
/** A saved number the server masked, for example ****6789. Saving it keeps the saved number. */
const SAVED_MASKED_NUMBER = /^\*{4}[A-Za-z0-9]{1,4}$/;
const ROUTING_WEIGHTS = [3, 7, 1, 3, 7, 1, 3, 7, 1] as const;
const MAX_AGE = 120;
const CENTS = 100;

export function isValidAbaRoutingNumber(routing: string): boolean {
  const cleaned = routing.trim();
  if (!ROUTING_PATTERN.test(cleaned)) return false;
  const sum = ROUTING_WEIGHTS.reduce((acc, w, i) => acc + w * Number(cleaned[i]), 0);
  return sum % 10 === 0;
}

export const emptyPerson = (): PersonForm => ({ firstName: '', lastName: '', ssn: '', age: '' });
export const emptyFiler = (): FilerForm => ({ ...emptyPerson(), isBlind: false });
export const emptyDependent = (): DependentForm => ({
  ...emptyPerson(),
  relationship: 'child',
  fullTimeStudent: false,
  permanentlyDisabled: false,
});
export const emptyW2Entry = (): W2EntryForm => ({
  employerName: '',
  wages: '',
  federalWithholding: '',
  stateCode: '',
  stateWages: '',
  stateWithholding: '',
  localWages: '',
  localWithholding: '',
});

export const emptySourceDocuments = (): SourceDocumentsForm => ({
  w2s: [emptyW2Entry()],
  interest1099Int: '',
  dividends1099Div: '',
  retirement1099R: '',
  ssa1099: '',
  unemployment1099G: '',
  nec1099Nec: '',
  tuition1098T: '',
  childCare2441: '',
  educatorExpenses: '',
  hsaCoverageType: 'none',
  hsaContributions: '',
  employerHsaContributions: '',
  iraDeduction: '',
  studentLoanInterest: '',
  acaEnrollmentPremium: '',
  acaSlcspPremium: '',
  acaAdvancePtc: '',
});

export const emptyRefundAllocation = (): RefundAllocationForm => ({
  routingNumber: '',
  accountType: 'checking',
  accountNumber: '',
  amountDollars: '',
});

export const emptyDirectDeposit = (): DirectDepositForm => ({
  mode: 'check',
  routingNumber: '',
  accountType: 'checking',
  accountNumber: '',
  allocations: [emptyRefundAllocation(), emptyRefundAllocation()],
});

export function rollUpSourceDocuments(docs: SourceDocumentsForm): {
  wages: string;
  federalWithholding: string;
  interest: string;
  otherIncome: string;
} {
  const sumCents = (values: string[]) =>
    values.reduce((acc, v) => acc + dollarsToCents(v), 0);
  const w2WagesCents = sumCents(docs.w2s.map((w) => w.wages));
  const w2WithholdingCents = sumCents(docs.w2s.map((w) => w.federalWithholding));
  const interestCents = dollarsToCents(docs.interest1099Int);
  // SSA-1099 and Schedule 1 adjustments are evaluated directly by the server calculators
  // (26 U.S.C. § 86 and Schedule 1 Part II) to prevent double-counting.
  const otherCents = sumCents([
    docs.dividends1099Div,
    docs.retirement1099R,
    docs.unemployment1099G,
    docs.nec1099Nec,
  ]);
  return {
    wages: centsToDollars(w2WagesCents),
    federalWithholding: centsToDollars(w2WithholdingCents),
    interest: centsToDollars(interestCents),
    otherIncome: centsToDollars(otherCents),
  };
}

export function isJoint(filingStatus: string | null | undefined): boolean {
  return filingStatus === 'married_joint';
}

export function dollarsToCents(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : Math.round(Number(trimmed) * CENTS);
}

export function centsToDollars(cents: unknown): string {
  const value = Number(cents);
  return Number.isFinite(value) && value !== 0 ? String(value / CENTS) : '';
}

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

/** A new form from the intake and its prefill, or the saved return's data when there is one. */
export function formFromSources(row: IntakeRow, saved?: Record<string, unknown> | null): ReturnForm {
  const prefill = row.prefill ?? {};
  const taxpayerSaved = (saved?.taxpayerInfo ?? {}) as Record<string, unknown>;
  const spouseSaved = (saved?.spouseInfo ?? {}) as Record<string, unknown>;
  const addressSaved = (saved?.address ?? {}) as Record<string, unknown>;
  const incomeSaved = (saved?.income ?? {}) as Record<string, unknown>;
  const dependentsSaved = Array.isArray(saved?.dependents) ? (saved!.dependents as Array<Record<string, unknown>>) : null;
  type PersonFallback = { firstName?: string; lastName?: string; ssn?: string; age?: number | string; isBlind?: boolean };
  const person = (savedPerson: Record<string, unknown>, fallback: PersonFallback): PersonForm => ({
    firstName: text(savedPerson.firstName ?? fallback.firstName),
    lastName: text(savedPerson.lastName ?? fallback.lastName),
    ssn: text(savedPerson.ssn ?? fallback.ssn),
    age: text(savedPerson.age ?? fallback.age),
  });
  const filer = (savedFiler: Record<string, unknown>, fallback: PersonFallback): FilerForm => ({
    ...person(savedFiler, fallback),
    isBlind: Boolean(savedFiler.isBlind ?? fallback.isBlind),
  });
  const hasSaved = Boolean(saved && Object.keys(saved).length > 0);
  const wages = hasSaved ? centsToDollars(incomeSaved.w2Income) : text(row.income.wages || '');
  const federalWithholding = centsToDollars(incomeSaved.federalWithholding);
  const interest = hasSaved ? centsToDollars(incomeSaved.interest) : text(row.income.interest || '');
  const otherIncome = hasSaved ? centsToDollars(incomeSaved.otherIncome) : text(row.income.otherIncome || '');

  const savedDocs =
    saved?.sourceDocuments && typeof saved.sourceDocuments === 'object'
      ? (saved.sourceDocuments as Record<string, unknown>)
      : null;
  const savedW2s = savedDocs && Array.isArray(savedDocs.w2s) && savedDocs.w2s.length > 0
    ? (savedDocs.w2s as Array<Record<string, unknown>>)
    : null;
  const sourceDocuments: SourceDocumentsForm | undefined = savedDocs && savedW2s
    ? {
        w2s: savedW2s.map((w) => ({
          employerName: text(w.employerName),
          wages: text(w.wages),
          federalWithholding: text(w.federalWithholding),
          stateCode: text(w.stateCode),
          stateWages: text(w.stateWages),
          stateWithholding: text(w.stateWithholding),
          localWages: text(w.localWages),
          localWithholding: text(w.localWithholding),
        })),
        interest1099Int: text(savedDocs.interest1099Int),
        dividends1099Div: text(savedDocs.dividends1099Div),
        retirement1099R: text(savedDocs.retirement1099R),
        ssa1099: text(savedDocs.ssa1099),
        unemployment1099G: text(savedDocs.unemployment1099G),
        nec1099Nec: text(savedDocs.nec1099Nec),
        tuition1098T: text(savedDocs.tuition1098T),
        childCare2441: text(savedDocs.childCare2441),
        educatorExpenses: text(savedDocs.educatorExpenses),
        hsaCoverageType:
          savedDocs.hsaCoverageType === 'self_only' || savedDocs.hsaCoverageType === 'family'
            ? savedDocs.hsaCoverageType
            : 'none',
        hsaContributions: text(savedDocs.hsaContributions),
        employerHsaContributions: text(savedDocs.employerHsaContributions),
        iraDeduction: text(savedDocs.iraDeduction),
        studentLoanInterest: text(savedDocs.studentLoanInterest),
        acaEnrollmentPremium: text(savedDocs.acaEnrollmentPremium),
        acaSlcspPremium: text(savedDocs.acaSlcspPremium),
        acaAdvancePtc: text(savedDocs.acaAdvancePtc),
      }
    : undefined;

  const savedDd =
    saved?.directDeposit && typeof saved.directDeposit === 'object'
      ? (saved.directDeposit as Record<string, unknown>)
      : null;
  const savedAllocs = savedDd && Array.isArray(savedDd.allocations)
    ? (savedDd.allocations as Array<Record<string, unknown>>)
    : [];
  const directDeposit: DirectDepositForm | undefined = savedDd
    ? {
        mode:
          savedDd.mode === 'single' || savedDd.mode === 'split_8888'
            ? savedDd.mode
            : 'check',
        routingNumber: text(savedDd.routingNumber),
        accountType: savedDd.accountType === 'savings' ? 'savings' : 'checking',
        accountNumber: text(savedDd.accountNumber),
        allocations:
          savedAllocs.length > 0
            ? savedAllocs.slice(0, 3).map((a) => ({
                routingNumber: text(a.routingNumber),
                accountType: a.accountType === 'savings' ? 'savings' : 'checking',
                accountNumber: text(a.accountNumber),
                amountDollars: text(a.amountDollars),
              }))
            : [emptyRefundAllocation(), emptyRefundAllocation()],
      }
    : undefined;

  return {
    taxpayer: filer(taxpayerSaved, {
      firstName: row.primaryFirstName ?? '',
      lastName: row.primaryLastName ?? '',
      ssn: prefill.taxpayer?.ssn,
      age: prefill.taxpayer?.age,
      isBlind: prefill.taxpayer?.isBlind,
    }),
    spouse: filer(spouseSaved, { ...(prefill.spouse ?? {}) }),
    address: {
      street: text(addressSaved.street ?? prefill.address?.street),
      city: text(addressSaved.city ?? prefill.address?.city),
      state: text(addressSaved.state ?? prefill.address?.state ?? row.state),
      zipCode: text(addressSaved.zipCode ?? prefill.address?.zipCode),
      county: text(addressSaved.county ?? prefill.address?.county),
    },
    wages,
    federalWithholding,
    interest,
    otherIncome,
    sourceDocuments,
    ...(directDeposit ? { directDeposit } : {}),
    dependents: (dependentsSaved ?? prefill.dependents ?? []).map((d) => ({
      firstName: text(d.firstName),
      lastName: text(d.lastName),
      ssn: text(d.ssn),
      age: text(d.age),
      relationship: text(d.relationship) || 'child',
      fullTimeStudent: Boolean(d.fullTimeStudent),
      permanentlyDisabled: Boolean(d.permanentlyDisabled),
    })),
  };
}

export type FormErrors = Record<string, string>;

export function validateForm(form: ReturnForm, filingStatus: string | null): FormErrors {
  const errors: FormErrors = {};
  const person = (key: string, p: PersonForm, label: string) => {
    if (!p.firstName.trim()) errors[`${key}.firstName`] = `Enter ${label} first name.`;
    if (!p.lastName.trim()) errors[`${key}.lastName`] = `Enter ${label} last name.`;
    if (!SSN_PATTERN.test(p.ssn.trim())) errors[`${key}.ssn`] = 'Enter the SSN as 123-45-6789.';
    const age = Number(p.age);
    if (p.age.trim() === '' || !Number.isInteger(age) || age < 0 || age > MAX_AGE) {
      errors[`${key}.age`] = 'Enter an age from 0 to 120.';
    }
  };
  person('taxpayer', form.taxpayer, "the taxpayer's");
  if (isJoint(filingStatus)) person('spouse', form.spouse, "the spouse's");
  if (!form.address.street.trim()) errors['address.street'] = 'Enter the street address.';
  if (!form.address.city.trim()) errors['address.city'] = 'Enter the city.';
  if (!STATE_PATTERN.test(form.address.state.trim().toUpperCase()) || !isUsStateCode(form.address.state)) errors['address.state'] = 'Choose the state from the list.';
  if (!ZIP_PATTERN.test(form.address.zipCode.trim())) errors['address.zipCode'] = 'Enter a 5 digit ZIP code.';
  if (form.address.state.trim().toUpperCase() === 'MD' && !form.address.county.trim()) {
    errors['address.county'] = 'Maryland tax needs the county.';
  }
  (['wages', 'federalWithholding', 'interest', 'otherIncome'] as const).forEach((key) => {
    const value = form[key].trim();
    if (value !== '' && !MONEY_PATTERN.test(value)) errors[key] = 'Enter dollars, for example 38000 or 38000.50.';
  });
  if (form.directDeposit?.mode === 'single') {
    if (!SAVED_MASKED_NUMBER.test(form.directDeposit.routingNumber) && !isValidAbaRoutingNumber(form.directDeposit.routingNumber)) {
      errors['directDeposit.routingNumber'] = 'Enter a valid 9-digit bank routing number.';
    }
    if (!SAVED_MASKED_NUMBER.test(form.directDeposit.accountNumber) && !ACCOUNT_PATTERN.test(form.directDeposit.accountNumber.trim())) {
      errors['directDeposit.accountNumber'] = 'Enter 1 to 17 letters or digits.';
    }
  } else if (form.directDeposit?.mode === 'split_8888') {
    const allocs = form.directDeposit.allocations;
    if (allocs.length < 2 || allocs.length > 3) {
      errors['directDeposit.allocations'] = 'Use 2 or 3 bank accounts for Form 8888.';
    }
    allocs.forEach((alloc, idx) => {
      if (!SAVED_MASKED_NUMBER.test(alloc.routingNumber) && !isValidAbaRoutingNumber(alloc.routingNumber)) {
        errors[`directDeposit.allocations.${idx}.routingNumber`] = 'Enter a valid 9-digit bank routing number.';
      }
      if (!SAVED_MASKED_NUMBER.test(alloc.accountNumber) && !ACCOUNT_PATTERN.test(alloc.accountNumber.trim())) {
        errors[`directDeposit.allocations.${idx}.accountNumber`] = 'Enter 1 to 17 letters or digits.';
      }
      const amt = alloc.amountDollars.trim();
      if (!MONEY_PATTERN.test(amt) || dollarsToCents(amt) <= 0) {
        errors[`directDeposit.allocations.${idx}.amountDollars`] = 'Enter a dollar amount over 0.';
      }
    });
  }
  form.dependents.forEach((d, index) => person(`dependents.${index}`, d, "the dependent's"));
  return errors;
}

/** The stored shape. Money in cents. */
export function toForm1040Data(form: ReturnForm, filingStatus: string | null): Record<string, unknown> {
  const person = (p: PersonForm) => ({
    firstName: p.firstName.trim(),
    lastName: p.lastName.trim(),
    ssn: p.ssn.trim(),
    age: Number(p.age),
  });
  const filer = (p: FilerForm) => ({
    ...person(p),
    ...(p.isBlind ? { isBlind: true } : {}),
  });
  const state = form.address.state.trim().toUpperCase();
  const hasDirectDeposit =
    form.directDeposit &&
    (form.directDeposit.mode === 'single' || form.directDeposit.mode === 'split_8888');
  return {
    taxpayerInfo: filer(form.taxpayer),
    ...(isJoint(filingStatus) ? { spouseInfo: filer(form.spouse) } : {}),
    address: {
      street: form.address.street.trim(),
      city: form.address.city.trim(),
      state,
      zipCode: form.address.zipCode.trim(),
      ...(state === 'MD' ? { county: form.address.county.trim() } : {}),
    },
    income: {
      w2Income: dollarsToCents(form.wages),
      federalWithholding: dollarsToCents(form.federalWithholding),
      interest: dollarsToCents(form.interest),
      otherIncome: dollarsToCents(form.otherIncome),
    },
    ...(form.sourceDocuments ? { sourceDocuments: form.sourceDocuments } : {}),
    ...(hasDirectDeposit ? { directDeposit: form.directDeposit } : {}),
    dependents: form.dependents.map((d) => ({
      ...person(d),
      relationship: d.relationship.trim() || 'child',
      childTaxCredit: Number(d.age) < 17,
      ...(d.fullTimeStudent ? { fullTimeStudent: true } : {}),
      ...(d.permanentlyDisabled ? { permanentlyDisabled: true } : {}),
    })),
  };
}
