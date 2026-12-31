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
  iraDeduction: string;
  studentLoanInterest: string;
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
const MAX_AGE = 120;
const CENTS = 100;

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
  iraDeduction: '',
  studentLoanInterest: '',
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
  const otherCents = Math.max(
    0,
    sumCents([
      docs.dividends1099Div,
      docs.retirement1099R,
      docs.ssa1099,
      docs.unemployment1099G,
      docs.nec1099Nec,
    ]) -
      sumCents([docs.iraDeduction, docs.studentLoanInterest]),
  );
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
        iraDeduction: text(savedDocs.iraDeduction),
        studentLoanInterest: text(savedDocs.studentLoanInterest),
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
    dependents: form.dependents.map((d) => ({
      ...person(d),
      relationship: d.relationship.trim() || 'child',
      childTaxCredit: Number(d.age) < 17,
      ...(d.fullTimeStudent ? { fullTimeStudent: true } : {}),
      ...(d.permanentlyDisabled ? { permanentlyDisabled: true } : {}),
    })),
  };
}
