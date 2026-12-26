/**
 * Form 1040 for tax year 2026, line by line, in whole dollars.
 *
 * Sources: the final 2026 Form 1040 (created 11/17/26), Schedule 8812 (8/18/26),
 * Schedule 2 (4/27/26), Schedule SE (4/27/26), Schedule 1-A (6/16/26), Form 8863
 * (4/28/26), and Publication 1040 (2026) for the tax and EIC tables. Schedule 3-A is
 * still a draft and lives in schedule-3-a.ts. Every amount comes from
 * lib/policy-parameters, which holds the source of each one.
 *
 * What the app does not ask about is listed in `checks`, in words for the preparer.
 */
import {
  getFederalAdditionalStandardDeduction,
  getFederalAmericanOpportunityCreditParameters,
  getFederalChildTaxCreditParameters,
  getFederalEducationCreditPhaseoutParameters,
  getFederalEitcInvestmentIncomeLimit,
  getFederalEitcParameters,
  getFederalIncomeTaxBrackets,
  getFederalIncomeTaxStandardDeduction,
  getFederalOtherDependentCredit,
  getFederalRefundableCtcEarnedIncomeParameters,
  getFederalSelfEmploymentTax,
  getFederalSeniorDeduction,
} from '@workspace/policy-parameters';
import { form1040WholeDollars } from '../../../../form1040WholeDollars';
import { earnedIncomeCreditTableAmount, regularIncomeTax } from './irs-table-method';
import {
  calculateSchedule3A,
  type RefundedCreditAnswer,
  type Schedule3AResult,
} from './schedule-3-a';

export const TAX_YEAR = 2026;

export type FilingStatus2026 = 'single' | 'married_joint' | 'married_separate' | 'head_of_household';

export interface Person2026 {
  /** Age at the end of 2026. The IRS counts someone born on January 1, 1962 as 65. */
  age: number;
  isBlind?: boolean;
}

export interface Dependent2026 {
  age: number;
  relationship: 'child' | 'other_dependent';
  fullTimeStudent?: boolean;
  permanentlyDisabled?: boolean;
}

/** Money is in cents, as the rest of the app stores it. Each form line is then whole dollars. */
export interface Form1040Input2026 {
  filingStatus: FilingStatus2026;
  taxpayer: Person2026;
  spouse?: Person2026;
  dependents: readonly Dependent2026[];
  wages: number;
  /** Interest, dividends and other investment income. Also tested against the EIC limit. */
  investmentIncome?: number;
  /** Other taxable income, such as a pension. Not earned income. */
  otherIncome?: number;
  selfEmploymentIncome?: number;
  businessExpenses?: number;
  /** Social security and Medicare tax withheld, W-2 boxes 4 and 6. Undefined when not entered. */
  socialSecurityAndMedicareWithheld?: number;
  federalWithholding?: number;
  qualifiedEducationExpenses?: number;
  numberOfStudents?: number;
  refundedCreditRuleInForce: boolean;
  refundedCreditAnswer?: RefundedCreditAnswer;
}

export interface Form1040Lines2026 {
  line1z: number;
  /** Interest, dividends and other taxable income, lines 2b to 7a together. */
  lines2bTo7a: number;
  line8: number;
  line9: number;
  line10: number;
  line11a: number;
  line12e: number;
  line13a: number;
  line14: number;
  line15: number;
  line16: number;
  line18: number;
  line19: number;
  line20: number;
  line22: number;
  line23: number;
  line24a: number;
  line25d: number;
  line27a: number;
  line28: number;
  line29: number;
  line32a: number;
  /** null while the filer's Schedule 3-A answer is missing. */
  line32b: number | null;
  line32c: number | null;
  line33: number | null;
  /** Refund. null while the filer's Schedule 3-A answer is missing. */
  line34: number | null;
  /** Amount owed. null while the filer's Schedule 3-A answer is missing. */
  line37: number | null;
}

export interface Form1040Result2026 {
  taxYear: typeof TAX_YEAR;
  lines: Form1040Lines2026;
  schedule3A: Schedule3AResult;
  /** Refund (positive) or amount owed (negative) for each Schedule 3-A result. */
  refundOrOwed: { creditsPaidOut: number; creditsNotPaidOut: number };
  scheduleC?: { gross: number; expenses: number; netProfit: number };
  selfEmploymentTax: { netEarnings: number; tax: number; deductiblePart: number };
  education: { total: number; nonrefundableBeforeLimit: number; refundable: number };
  children: { childTaxCredit: number; earnedIncomeCredit: number; otherDependents: number };
  /** Things the preparer has to check by hand because the app does not ask. */
  checks: string[];
}

const SENIOR_AGE = 65;
/** IRC 32(c)(3) and Publication 596 (2026), Rule 8. */
const EIC_CHILD_AGE_EXCLUSIVE = 19;
const EIC_STUDENT_AGE_EXCLUSIVE = 24;
/** IRC 32(c)(1)(A)(ii) and Publication 596 (2026), Rule 11: at least 25 but under 65. */
const EIC_NO_CHILD_MINIMUM_AGE = 25;
const EIC_NO_CHILD_AGE_EXCLUSIVE = 65;
const MAXIMUM_EIC_CHILDREN = 3;
const MAXIMUM_AGE = 120;
/** Form 8863 (2026), lines 6 and 17: the phaseout fraction is rounded to at least three places. */
const EDUCATION_FRACTION_PLACES = 1_000;
/** Form 8863 (2026), lines 11 and 12: 20% of up to $10,000 per return. */
const LIFETIME_LEARNING_EXPENSE_LIMIT = 10_000;
const LIFETIME_LEARNING_RATE = 0.2;
const CENTS = 100;
const PERCENT = 100;

/** Rounds to the nearest dollar, one half up, without the usual floating point slip. */
const roundDollars = (value: number): number => Math.floor(Number((value + 0.5).toFixed(6)));

const dollars = (cents: number | undefined): number => form1040WholeDollars(cents ?? 0);

function assertPerson(person: Person2026, name: string): void {
  if (!Number.isInteger(person.age) || person.age < 0 || person.age > MAXIMUM_AGE) {
    throw new RangeError(`${name} age must be a whole number from 0 to ${MAXIMUM_AGE}.`);
  }
}

function assertInput(input: Form1040Input2026): void {
  const money = [
    input.wages,
    input.investmentIncome,
    input.otherIncome,
    input.selfEmploymentIncome,
    input.businessExpenses,
    input.socialSecurityAndMedicareWithheld,
    input.federalWithholding,
    input.qualifiedEducationExpenses,
  ];
  if (money.some(value => value !== undefined && (!Number.isSafeInteger(value) || value < 0))) {
    throw new RangeError('Tax amounts must be whole cents, zero or more.');
  }
  assertPerson(input.taxpayer, 'Taxpayer');
  if (input.filingStatus === 'married_joint') {
    if (!input.spouse) throw new RangeError('A joint return needs the spouse.');
    assertPerson(input.spouse, 'Spouse');
  }
  input.dependents.forEach(dependent => assertPerson(dependent, 'Dependent'));
  const students = input.numberOfStudents ?? 0;
  if (!Number.isInteger(students) || students < 0) {
    throw new RangeError('Number of students must be a whole number, zero or more.');
  }
}

/** Schedule SE, Part I. */
function selfEmployment(netProfit: number, wages: number) {
  const rules = getFederalSelfEmploymentTax(TAX_YEAR);
  const unrounded = Math.max(0, netProfit) * rules.netEarningsShare;
  if (unrounded < rules.minimumNetEarnings) return { netEarnings: 0, tax: 0, deductiblePart: 0 };
  const netEarnings = roundDollars(unrounded);
  const socialSecurityRoom = Math.max(0, rules.socialSecurityMaximum - wages);
  const tax =
    roundDollars(Math.min(netEarnings, socialSecurityRoom) * rules.socialSecurityRate) +
    roundDollars(netEarnings * rules.medicareRate);
  return { netEarnings, tax, deductiblePart: roundDollars(tax * rules.deductibleShare) };
}

/** Form 1040, line 12e, with the extra amounts for age 65 or older and blindness. */
function standardDeduction(input: Form1040Input2026, filers: readonly Person2026[]): number {
  const policyStatus = {
    single: 'single',
    head_of_household: 'head_of_household',
    married_joint: 'married_filing_jointly',
    married_separate: 'married_filing_separately',
  }[input.filingStatus];
  const extra = getFederalAdditionalStandardDeduction(TAX_YEAR);
  const unmarried = input.filingStatus === 'single' || input.filingStatus === 'head_of_household';
  const boxes = filers.reduce(
    (count, person) => count + Number(person.age >= SENIOR_AGE) + Number(Boolean(person.isBlind)),
    0,
  );
  return (
    getFederalIncomeTaxStandardDeduction(TAX_YEAR, policyStatus) +
    boxes * (unmarried ? extra.unmarried : extra.married)
  );
}

/** Schedule 1-A, Part V. A married filer must file jointly. */
function seniorDeduction(input: Form1040Input2026, filers: readonly Person2026[], agi: number): number {
  const rules = getFederalSeniorDeduction(TAX_YEAR);
  if (input.filingStatus === 'married_separate') return 0;
  const start = rules.phaseoutStart[input.filingStatus === 'married_joint' ? 'joint' : 'other'];
  const reduction = roundDollars(Math.max(0, agi - start) * rules.phaseoutRate);
  const each = Math.max(0, rules.perPerson - reduction);
  return each * filers.filter(person => person.age >= rules.minimumAge).length;
}

/** Form 8863. The refundable part is line 8. The rest is limited by tax. */
function educationCredits(input: Form1040Input2026, agi: number) {
  const none = { total: 0, nonrefundableBeforeLimit: 0, refundable: 0 };
  const expenses = dollars(input.qualifiedEducationExpenses);
  if (expenses === 0 || input.filingStatus === 'married_separate') return none;
  const group = input.filingStatus === 'married_joint' ? 'joint' : 'other';
  const phaseout = getFederalEducationCreditPhaseoutParameters(TAX_YEAR);
  const end = phaseout.phaseOutEndCents[group] / CENTS;
  const width = end - phaseout.phaseOutStartCents[group] / CENTS;
  if (agi >= end) return none;
  const fraction =
    Math.min(EDUCATION_FRACTION_PLACES, Math.round(((end - agi) / width) * EDUCATION_FRACTION_PLACES)) /
    EDUCATION_FRACTION_PLACES;
  const students = input.numberOfStudents ?? 0;
  if (students === 0) {
    const credit = roundDollars(
      Math.min(expenses, LIFETIME_LEARNING_EXPENSE_LIMIT) * LIFETIME_LEARNING_RATE * fraction,
    );
    return { total: credit, nonrefundableBeforeLimit: credit, refundable: 0 };
  }
  const rules = getFederalAmericanOpportunityCreditParameters(TAX_YEAR);
  const perStudent = Math.min(
    Math.floor(expenses / students),
    rules.maximumQualifiedExpensesPerStudentDollars,
  );
  const firstBand = Math.min(perStudent, rules.firstExpenseBandDollars);
  const creditPerStudent = roundDollars(
    (firstBand * rules.firstBandCreditPercent +
      (perStudent - firstBand) * rules.remainingBandCreditPercent) /
      PERCENT,
  );
  const total = roundDollars(creditPerStudent * students * fraction);
  const refundable = roundDollars((total * rules.refundableCreditPercent) / PERCENT);
  return { total, nonrefundableBeforeLimit: total - refundable, refundable };
}

/** Form 1040, line 27a, with the EIC worksheet: look up earned income, then AGI if it is past the limit. */
function earnedIncomeCredit(
  input: Form1040Input2026,
  filers: readonly Person2026[],
  children: number,
  earnedIncome: number,
  agi: number,
): number {
  if (input.filingStatus === 'married_separate' || earnedIncome < 1) return 0;
  if (dollars(input.investmentIncome) > getFederalEitcInvestmentIncomeLimit(TAX_YEAR)) return 0;
  const ageTestMet = filers.some(
    person => person.age >= EIC_NO_CHILD_MINIMUM_AGE && person.age < EIC_NO_CHILD_AGE_EXCLUSIVE,
  );
  if (children === 0 && !ageTestMet) return 0;
  const range = input.filingStatus === 'married_joint' ? 'joint' : 'other';
  const rules = getFederalEitcParameters(TAX_YEAR)[Math.min(children, MAXIMUM_EIC_CHILDREN)]!;
  const agiCredit = earnedIncomeCreditTableAmount(Math.max(0, agi), rules, range);
  if (agi >= rules.phaseOutEnd[range]) return 0;
  const earnedCredit = earnedIncomeCreditTableAmount(earnedIncome, rules, range);
  if (agi === earnedIncome || agi < rules.phaseOutStart[range]) return earnedCredit;
  return Math.min(earnedCredit, agiCredit);
}

/** Schedule 8812: line 19 (against income tax) and line 28 (additional child tax credit). */
function childTaxCredits(facts: {
  joint: boolean;
  agi: number;
  children: number;
  otherDependents: number;
  /** Form 1040 line 18 less Schedule 3 credits that come first. Self-employment tax is not in it. */
  taxLimit: number;
  earnedIncome: number;
  payrollTaxes: number | undefined;
  halfSelfEmploymentTax: number;
  earnedIncomeCredit: number;
}): { line19: number; line28: number; payrollTestMissing: boolean } {
  const rules = getFederalChildTaxCreditParameters(TAX_YEAR);
  const refundRules = getFederalRefundableCtcEarnedIncomeParameters(TAX_YEAR);
  const line8 =
    facts.children * rules.perChild + facts.otherDependents * getFederalOtherDependentCredit(TAX_YEAR);
  const over = Math.max(0, facts.agi - rules.phaseoutStart[facts.joint ? 'joint' : 'other']);
  const line11 = Math.ceil(over / rules.phaseoutIncrement) * rules.reductionPerIncrement;
  const line12 = Math.max(0, line8 - line11);
  const line14 = Math.min(line12, facts.taxLimit);
  const line17 = Math.min(line12 - line14, facts.children * rules.refundablePerChild);
  const line20 = roundDollars(
    Math.max(0, facts.earnedIncome - refundRules.earnedIncomeThreshold) * refundRules.rate,
  );
  const partIIB =
    facts.children >= refundRules.alternativeTestMinimumChildren && line20 < line17;
  if (!partIIB) return { line19: line14, line28: Math.min(line17, line20), payrollTestMissing: false };
  // Lines 21 to 26. Without the W-2 amounts, line 20 alone is used, which can only be too low.
  const line25 = Math.max(
    0,
    (facts.payrollTaxes ?? 0) + facts.halfSelfEmploymentTax - facts.earnedIncomeCredit,
  );
  return {
    line19: line14,
    line28: Math.min(line17, Math.max(line20, line25)),
    payrollTestMissing: facts.payrollTaxes === undefined,
  };
}

const isEicChild = (dependent: Dependent2026): boolean =>
  dependent.relationship === 'child' &&
  (dependent.age < EIC_CHILD_AGE_EXCLUSIVE ||
    (dependent.age < EIC_STUDENT_AGE_EXCLUSIVE && Boolean(dependent.fullTimeStudent)) ||
    Boolean(dependent.permanentlyDisabled));

export function calculateForm1040For2026(input: Form1040Input2026): Form1040Result2026 {
  assertInput(input);
  const joint = input.filingStatus === 'married_joint';
  const filers = joint ? [input.taxpayer, input.spouse!] : [input.taxpayer];
  const checks: string[] = [];

  const gross = dollars(input.selfEmploymentIncome);
  const expenses = dollars(input.businessExpenses);
  const netProfit = gross - expenses;
  const line1z = dollars(input.wages);
  const lines2bTo7a = dollars(input.investmentIncome) + dollars(input.otherIncome);
  const line8 = netProfit;
  const line9 = line1z + lines2bTo7a + line8;
  const selfEmploymentTax = selfEmployment(netProfit, line1z);
  const line10 = selfEmploymentTax.deductiblePart;
  const line11a = line9 - line10;

  const line12e = standardDeduction(input, filers);
  const line13a = seniorDeduction(input, filers, line11a);
  const line14 = line12e + line13a;
  const line15 = Math.max(0, line11a - line14);
  const policyStatus = {
    single: 'single',
    head_of_household: 'head_of_household',
    married_joint: 'married_filing_jointly',
    married_separate: 'married_filing_separately',
  }[input.filingStatus];
  const line16 = regularIncomeTax(line15, getFederalIncomeTaxBrackets(TAX_YEAR, policyStatus));
  const line18 = line16;

  const childAge = getFederalChildTaxCreditParameters(TAX_YEAR).qualifyingChildAgeExclusive;
  const ctcChildren = input.dependents.filter(
    dependent => dependent.relationship === 'child' && dependent.age < childAge,
  ).length;
  const eicChildren = input.dependents.filter(isEicChild).length;
  const otherDependents = input.dependents.length - ctcChildren;

  // Earned income for both credits: wages plus net profit less half of self-employment tax.
  const earnedIncome = line1z + netProfit - selfEmploymentTax.deductiblePart;
  const education = educationCredits(input, line11a);
  const line20 = Math.min(education.nonrefundableBeforeLimit, line18);
  const line27a = earnedIncomeCredit(input, filers, eicChildren, earnedIncome, line11a);
  const child = childTaxCredits({
    joint,
    agi: Math.max(0, line11a),
    children: ctcChildren,
    otherDependents,
    taxLimit: line18 - line20,
    earnedIncome,
    payrollTaxes:
      input.socialSecurityAndMedicareWithheld === undefined
        ? undefined
        : dollars(input.socialSecurityAndMedicareWithheld),
    halfSelfEmploymentTax: selfEmploymentTax.deductiblePart,
    earnedIncomeCredit: line27a,
  });
  const line19 = child.line19;
  const line22 = Math.max(0, line18 - line19 - line20);
  const line23 = selfEmploymentTax.tax;
  const line24a = line22 + line23;
  const line25d = dollars(input.federalWithholding);
  const line28 = child.line28;
  const line29 = education.refundable;
  const line32a = line27a + line28 + line29;

  const schedule3A = calculateSchedule3A({
    line32a,
    line31: 0,
    line24a,
    schedule2Line20: 0,
    ruleInForce: input.refundedCreditRuleInForce,
    answer: input.refundedCreditAnswer,
  });
  const balance = (line32b: number): number => line25d + line32a - line32b - line24a;
  const line32b = schedule3A.line32b;
  const line32c = line32b === null ? null : line32a - line32b;
  const difference = line32b === null ? null : balance(line32b);

  if (joint === false && input.filingStatus === 'married_separate') {
    checks.push(
      'Married filing separately: the earned income credit is left at zero. A separated spouse with a child can qualify in some cases. See Publication 596, Rule 3.',
    );
  }
  if (child.payrollTestMissing) {
    checks.push(
      'With 3 or more children, the additional child tax credit can be higher once the social security and Medicare tax from the W-2 (boxes 4 and 6) is counted. The app does not have those amounts, so the credit shown can be too low.',
    );
  }
  if (netProfit > 0) {
    checks.push(
      'Self-employment: the business income deduction (Form 1040, line 13b) is not included, so the tax shown can be too high.',
    );
  }
  if (education.total > 0) {
    // 26 U.S.C. 25A(g)(1), for tax years after 2025, and Form 8863 (2026), Before you begin. The app
    // cannot see whether a number is valid for work or when it was issued, so a person has to check.
    // One spouse being enough is how the draft 2026 Form 1040 instructions read the law.
    checks.push(
      'Education credit: for 2026 both the American opportunity credit and the lifetime learning credit need a Social Security number that is valid for work and was issued before the return due date, including extensions. The filer needs one. On a joint return, the draft IRS instructions say one spouse is enough. A student who is not the filer or spouse needs one too. Without them, no education credit is allowed. See Form 8863, "Before you begin".',
    );
  }
  if (line29 > 0) {
    checks.push('American opportunity credit: check on Form 8863 that a filer under age 24 can take the refundable part.');
  }
  if (line27a > 0 || ctcChildren > 0) {
    checks.push(
      'Check that each filer and child has a Social Security number valid for work, issued by the return due date.',
    );
  }
  checks.push(
    'The app does not ask about tips, overtime, car loan interest (Schedule 1-A) or gifts to charity (line 12f). Any of these can lower the tax.',
  );

  return {
    taxYear: TAX_YEAR,
    lines: {
      line1z,
      lines2bTo7a,
      line8,
      line9,
      line10,
      line11a,
      line12e,
      line13a,
      line14,
      line15,
      line16,
      line18,
      line19,
      line20,
      line22,
      line23,
      line24a,
      line25d,
      line27a,
      line28,
      line29,
      line32a,
      line32b,
      line32c,
      line33: line32c === null ? null : line25d + line32c,
      line34: difference === null ? null : Math.max(0, difference),
      line37: difference === null ? null : Math.max(0, -difference),
    },
    schedule3A,
    refundOrOwed: {
      creditsPaidOut: balance(0),
      creditsNotPaidOut: balance(schedule3A.ruleInForce ? schedule3A.line6 : 0),
    },
    ...(gross > 0 ? { scheduleC: { gross, expenses, netProfit } } : {}),
    selfEmploymentTax,
    education,
    children: { childTaxCredit: ctcChildren, earnedIncomeCredit: eicChildren, otherDependents },
    checks,
  };
}
