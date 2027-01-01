/**
 * Intake interview: the questions, their checks and the "what to bring" list.
 *
 * Pure functions with no network or storage. The page asks one question per
 * screen and posts the result to POST /api/intake. That route stores names,
 * filing status, dependents and three income totals. The other answers
 * (income types and situations) only drive the document list on screen.
 * They are not saved.
 */

export const INTERVIEW_STEPS = [
  'name',
  'status',
  'dependents',
  'incomeTypes',
  'amounts',
  'situations',
  'review',
] as const;
export type InterviewStep = (typeof INTERVIEW_STEPS)[number];

export const FILING_STATUS_OPTIONS = [
  { value: 'single', label: 'Single' },
  { value: 'married_joint', label: 'Married, filing together' },
  { value: 'married_separate', label: 'Married, filing separately' },
  { value: 'head_of_household', label: 'Head of household' },
  { value: 'widow', label: 'Qualifying surviving spouse' },
] as const;

export const INCOME_TYPE_OPTIONS = [
  { value: 'job', label: 'A job (you get a W-2)' },
  { value: 'selfEmployment', label: 'Self-employment or gig work' },
  { value: 'unemployment', label: 'Unemployment benefits' },
  { value: 'interest', label: 'Bank interest or dividends' },
  { value: 'retirement', label: 'Social Security, pension or retirement withdrawals' },
  { value: 'none', label: 'No income in this tax year' },
] as const;
export type IncomeType = (typeof INCOME_TYPE_OPTIONS)[number]['value'];

export const SITUATION_OPTIONS = [
  { value: 'childcare', label: 'I paid for child care so I could work' },
  { value: 'tuition', label: 'Someone in my household paid college tuition' },
  { value: 'studentLoan', label: 'I paid student loan interest' },
  { value: 'marketplace', label: 'I had health insurance from the Marketplace (healthcare.gov)' },
] as const;
export type Situation = (typeof SITUATION_OPTIONS)[number]['value'];

export interface InterviewAnswers {
  /** Empty until the person picks one. The server then uses last year. */
  taxYear?: string;
  firstName: string;
  lastName: string;
  filingStatus: string;
  dependents: string;
  incomeTypes: IncomeType[];
  wages: string;
  interest: string;
  otherIncome: string;
  situations: Situation[];
  filingMode?: 'vita' | 'diy';
}

export const EMPTY_ANSWERS: InterviewAnswers = {
  firstName: '',
  lastName: '',
  filingStatus: '',
  dependents: '',
  incomeTypes: [],
  wages: '',
  interest: '',
  otherIncome: '',
  situations: [],
};

export type StepErrors = Record<string, string>;

const MAX_DOLLARS = 10_000_000;
const MAX_DEPENDENTS = 50;
const MAX_NAME = 100;
// Whole number written with digits only, like "3" or "0". Rejects "2.5" and "-1".
// Test: https://regex101.com/?regex=%5E%5Cd%2B%24&flavor=javascript&testString=3%0A2.5%0A-1
const WHOLE_NUMBER = /^\d+$/;
// Whole dollars with an optional cents part, like "24000" or "120.50". Rejects "$5" and "-3".
// Test: https://regex101.com/?regex=%5E%5Cd%2B(%5C.%5Cd%7B1%2C2%7D)%3F%24&flavor=javascript&testString=24000%0A120.50%0A%245
const DOLLARS = /^\d+(\.\d{1,2})?$/;

export const AMOUNT_FIELDS = ['wages', 'interest', 'otherIncome'] as const;
export type AmountField = (typeof AMOUNT_FIELDS)[number];

/** Which amount fields the person must be asked about, given the income types they chose. */
export function amountFieldsFor(types: readonly IncomeType[]): AmountField[] {
  const fields: AmountField[] = [];
  if (types.includes('job')) fields.push('wages');
  if (types.includes('interest')) fields.push('interest');
  if (
    types.includes('selfEmployment') ||
    types.includes('unemployment') ||
    types.includes('retirement')
  ) {
    fields.push('otherIncome');
  }
  return fields;
}

/**
 * Steps the person sees. The amounts step is skipped only once income types are
 * chosen and none of them needs an amount. Before that it counts, so the total
 * shown does not change under the person on the first questions.
 */
export function visibleSteps(answers: InterviewAnswers): InterviewStep[] {
  const skipAmounts = answers.incomeTypes.length > 0 && amountFieldsFor(answers.incomeTypes).length === 0;
  return INTERVIEW_STEPS.filter((step) => step !== 'amounts' || !skipAmounts);
}

function checkAmount(value: string, example: string): string | undefined {
  const text = value.trim();
  if (text === '') return undefined;
  if (!DOLLARS.test(text) || Number(text) > MAX_DOLLARS) {
    return `Enter a dollar amount with numbers only, like ${example}.`;
  }
  return undefined;
}

const AMOUNT_EXAMPLES: Record<AmountField, string> = { wages: '24000', interest: '120', otherIncome: '3000' };

const validators: Record<InterviewStep, (answers: InterviewAnswers) => StepErrors> = {
  name: (answers) => {
    const errors: StepErrors = {};
    const first = answers.firstName.trim();
    const last = answers.lastName.trim();
    if (first === '') errors.firstName = 'Please enter your first name.';
    else if (first.length > MAX_NAME) errors.firstName = 'Use 100 letters or fewer.';
    if (last === '') errors.lastName = 'Please enter your last name.';
    else if (last.length > MAX_NAME) errors.lastName = 'Use 100 letters or fewer.';
    return errors;
  },
  status: (answers): StepErrors =>
    FILING_STATUS_OPTIONS.some((o) => o.value === answers.filingStatus)
      ? {}
      : { filingStatus: 'Please choose one. A volunteer can help if you are not sure.' },
  dependents: (answers): StepErrors => {
    const text = answers.dependents.trim();
    if (text === '') return { dependents: 'Enter 0 if you support no one else.' };
    if (!WHOLE_NUMBER.test(text) || Number(text) > MAX_DEPENDENTS) {
      return { dependents: 'Enter a whole number from 0 to 50.' };
    }
    return {};
  },
  incomeTypes: (answers): StepErrors =>
    answers.incomeTypes.length === 0 ? { incomeTypes: 'Choose at least one, or "No income".' } : {},
  amounts: (answers) => {
    const errors: StepErrors = {};
    amountFieldsFor(answers.incomeTypes).forEach((field) => {
      const message = checkAmount(answers[field], AMOUNT_EXAMPLES[field]);
      if (message) errors[field] = message;
    });
    return errors;
  },
  situations: () => ({}),
  review: () => ({}),
};

export function validateStep(step: InterviewStep, answers: InterviewAnswers): StepErrors {
  return validators[step](answers);
}

/** Every step must pass before a submit. Returns the first failing step, if any. */
export function firstInvalidStep(answers: InterviewAnswers): InterviewStep | null {
  return (
    visibleSteps(answers).find((step) => Object.keys(validateStep(step, answers)).length > 0) ?? null
  );
}

const toNumber = (text: string): number => (text.trim() === '' ? 0 : Number(text));

export interface IntakePayload {
  taxYear?: number;
  household: { firstName: string; lastName: string; filingStatus: string; dependents: number };
  income: { wages: number; interest: number; otherIncome: number };
  filingMode?: 'vita' | 'diy';
}

/** The body for POST /api/intake. Amounts for income types the person did not choose are 0. */
export function toIntakePayload(answers: InterviewAnswers): IntakePayload {
  const asked = new Set(amountFieldsFor(answers.incomeTypes));
  const amount = (field: AmountField) => (asked.has(field) ? toNumber(answers[field]) : 0);
  return {
    ...(answers.taxYear ? { taxYear: Number(answers.taxYear) } : {}),
    ...(answers.filingMode === 'diy' ? { filingMode: 'diy' as const } : {}),
    household: {
      firstName: answers.firstName.trim(),
      lastName: answers.lastName.trim(),
      filingStatus: answers.filingStatus,
      dependents: toNumber(answers.dependents),
    },
    income: {
      wages: amount('wages'),
      interest: amount('interest'),
      otherIncome: amount('otherIncome'),
    },
  };
}

export interface ChecklistItem {
  id: string;
  label: string;
  why: string;
}

/** Documents to bring to the appointment, from the answers. Plain language, no tax advice. */
export function documentChecklist(answers: InterviewAnswers): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { id: 'photo-id', label: 'Photo ID', why: 'A volunteer must confirm who you are.' },
    {
      id: 'ssn-cards',
      label: 'Social Security card or ITIN letter for each person on the return',
      why: 'Names and numbers must match what the IRS has.',
    },
    {
      id: 'itin-expiry',
      label: 'If anyone has an ITIN, check that it has not expired',
      why: 'An ITIN expires if it is not used on a federal tax return for 3 tax years in a row. Older ITINs issued before 2013 also expired from 2017 to 2020. An expired ITIN can delay your return and credits. Renew it with Form W-7 before you file.',
    },
    { id: 'last-return', label: 'Last year\u2019s tax return, if you have it', why: 'It helps check names and carry-over amounts.' },
    { id: 'bank', label: 'Bank routing and account number for direct deposit', why: 'Direct deposit is the fastest way to get a refund.' },
  ];
  const has = (type: IncomeType) => answers.incomeTypes.includes(type);
  const did = (situation: Situation) => answers.situations.includes(situation);
  const add = (condition: boolean, item: ChecklistItem) => {
    if (condition) items.push(item);
  };
  add(answers.filingStatus === 'married_joint', {
    id: 'spouse',
    label: 'Your spouse\u2019s photo ID and Social Security card or ITIN letter',
    why: 'Both spouses sign a joint return.',
  });
  add(toNumber(answers.dependents) > 0, {
    id: 'dependents',
    label: 'Social Security card or ITIN letter and birth date for each dependent',
    why: 'Credits for children need a valid number for each child.',
  });
  add(has('job'), { id: 'w2', label: 'Every W-2 form', why: 'It shows your pay and the tax already withheld.' });
  add(has('selfEmployment'), {
    id: 'self-employment',
    label: 'Records of money earned and money spent on the work, and any 1099-NEC or 1099-K',
    why: 'Profit is income minus expenses.',
  });
  add(has('unemployment'), { id: '1099g', label: 'Form 1099-G for unemployment benefits', why: 'Unemployment benefits are taxable income.' });
  add(has('interest'), { id: '1099int', label: 'Forms 1099-INT and 1099-DIV', why: 'Interest and dividends are taxable income.' });
  add(has('retirement'), { id: '1099r', label: 'Form SSA-1099 or Form 1099-R', why: 'It shows what you received and any tax withheld.' });
  add(did('childcare'), {
    id: 'childcare',
    label: 'Name, address and tax ID of each child care provider, and what you paid',
    why: 'The child and dependent care credit needs the provider\u2019s details.',
  });
  add(did('tuition'), { id: '1098t', label: 'Form 1098-T from the school', why: 'It shows tuition paid for education credits.' });
  add(did('studentLoan'), { id: '1098e', label: 'Form 1098-E for student loan interest', why: 'It shows the interest you paid.' });
  add(did('marketplace'), { id: '1095a', label: 'Form 1095-A from the Marketplace', why: 'It is needed to reconcile premium tax credits.' });
  return items;
}
