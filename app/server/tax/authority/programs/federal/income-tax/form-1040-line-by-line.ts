/**
 * Form 1040 for tax years 2025 and 2026, line by line, in whole dollars.
 *
 * 2025 sources: the 2025 Form 1040 (created 9/5/25), Schedule 1-A (11/4/25), Schedule 8812
 * (7/30/25), Schedule SE (5/7/25), Form 8863 (9/23/25), the 2025 Form 1040 instructions with
 * the tax and EIC tables, and Publication 596 (2025).
 *
 * 2026 sources: the final 2026 Form 1040 (created 11/17/26), Schedule 8812 (8/18/26),
 * Schedule 2 (4/27/26), Schedule SE (4/27/26), Schedule 1-A (6/16/26), Form 8863
 * (4/28/26), and Publication 1040 (2026) for the tax and EIC tables. Schedule 3-A is
 * still a draft and lives in schedule-3-a.ts.
 *
 * Every amount comes from lib/policy-parameters, which holds the source of each one. The
 * two forms work the same way. They number a few lines differently, and only 2026 has Schedule 3-A.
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
import { calculateTaxableSocialSecurity } from './social-security-worksheet';
import {
  calculateSchedule1Adjustments,
  type Schedule1AdjustmentsResult,
} from './schedule-1-adjustments';
import { calculateForm2441Credit, type Form2441Result } from './form-2441-cdcc';
import { calculateForm8962Ptc, type Form8962Result } from './form-8962-ptc';
import type { HsaCoverageType } from './form-8889-hsa';

/** The tax years figured here. Earlier years use the older calculation in tax-rules-engine.ts. */
export type Form1040LineYear = 2025 | 2026;

export const isForm1040LineYear = (taxYear: number): taxYear is Form1040LineYear =>
  taxYear === 2025 || taxYear === 2026;

export type Form1040FilingStatus = 'single' | 'married_joint' | 'married_separate' | 'head_of_household';

export interface Form1040Person {
  /** Age at the end of the tax year. The IRS counts someone born on January 1, 1961 as 65 at the end of 2025. */
  age: number;
  isBlind?: boolean;
}

export interface Form1040Dependent {
  age: number;
  relationship: 'child' | 'other_dependent';
  fullTimeStudent?: boolean;
  permanentlyDisabled?: boolean;
}

/** Money is in cents, as the rest of the app stores it. Each form line is then whole dollars. */
export interface Form1040Input {
  filingStatus: Form1040FilingStatus;
  taxpayer: Form1040Person;
  spouse?: Form1040Person;
  dependents: readonly Form1040Dependent[];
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
  /** Form SSA-1099 Box 5 gross Social Security benefits, in cents. */
  socialSecurityBenefits?: number;
  /** Form 1040 line 2a tax-exempt interest, in cents (affects § 86 SS taxability). */
  taxExemptInterest?: number;
  /** True when MFS spouses lived apart all year (affects § 86 SS base amount). */
  livedApartAllYear?: boolean;
  /** Schedule 1 line 11 educator expenses, in cents. */
  educatorExpenses?: number;
  /** Form 8889 HSA coverage type and contributions, in cents. */
  hsaCoverageType?: HsaCoverageType;
  hsaContributions?: number;
  employerHsaContributions?: number;
  /** Schedule 1 line 20 Traditional IRA contributions, in cents. */
  traditionalIraContributions?: number;
  /** Schedule 1 line 21 Student loan interest paid, in cents. */
  studentLoanInterestPaid?: number;
  /** Form 2441 qualifying child and dependent care expenses, in cents. */
  childCareExpenses?: number;
  childCareQualifyingPersons?: number;
  spouseEarnedIncome?: number;
  employerDependentCareBenefits?: number;
  /** Form 1095-A / Form 8962 ACA Premium Tax Credit inputs, in cents. */
  aca1095A?: {
    enrollmentPremium: number;
    slcspPremium: number;
    advancePtc: number;
    stateCode?: string;
  };
}

export interface Form1040Input2026 extends Form1040Input {
  refundedCreditRuleInForce: boolean;
  refundedCreditAnswer?: RefundedCreditAnswer;
}

/** The amounts both years have, by meaning. Whole dollars. */
export interface Form1040Totals {
  totalIncome: number;
  adjustedGrossIncome: number;
  standardDeduction: number;
  /** Schedule 1-A: the deduction for people 65 or older. */
  seniorDeduction: number;
  taxableIncome: number;
  incomeTax: number;
  /** Line 19: child tax credit and credit for other dependents, up to the tax. */
  childAndDependentCredit: number;
  /** Line 20: the education credit that is not refundable, up to the tax. */
  educationCreditAgainstTax: number;
  totalTax: number;
  federalWithholding: number;
  earnedIncomeCredit: number;
  /** Line 28. */
  additionalChildTaxCredit: number;
  /** Lines 27a, 28 and 29 together (plus Form 8962 net PTC when present). */
  refundableCredits: number;
}

export interface Form1040Lines2025 {
  line1z: number;
  /** Interest, dividends and other taxable income, lines 2b to 7a together. */
  lines2bTo7a: number;
  line8: number;
  line9: number;
  line10: number;
  line11a: number;
  line12e: number;
  line13b: number;
  line14: number;
  line15: number;
  line16: number;
  line18: number;
  line19: number;
  line20: number;
  line22: number;
  line23: number;
  line24: number;
  line25d: number;
  line27a: number;
  line28: number;
  line29: number;
  line32: number;
  line33: number;
  /** Refund. */
  line34: number;
  /** Amount owed. */
  line37: number;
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

interface Form1040Details {
  totals: Form1040Totals;
  scheduleC?: { gross: number; expenses: number; netProfit: number };
  selfEmploymentTax: { netEarnings: number; tax: number; deductiblePart: number };
  education: { total: number; nonrefundableBeforeLimit: number; refundable: number };
  children: { childTaxCredit: number; earnedIncomeCredit: number; otherDependents: number };
  /** Populated only when SSA-1099 gross benefits were entered. */
  socialSecurity?: { grossBenefits: number; taxableBenefits: number };
  /** Populated only when Schedule 1 adjustments beyond SE tax were entered. */
  schedule1Adjustments?: Omit<Schedule1AdjustmentsResult, 'checks'>;
  /** Populated only when Form 2441 expenses were entered. */
  childCareCredit?: Omit<Form2441Result, 'checks'>;
  /** Populated only when Form 1095-A amounts were entered. */
  premiumTaxCredit?: Omit<Form8962Result, 'checks'>;
  /** The earned income credit without the minimum age of 25. Maryland's credit starts from it. */
  earnedIncomeCreditAtAnyYoungerAge: number;
  /** Things the preparer has to check by hand because the app does not ask. */
  checks: string[];
}

export interface Form1040Result2025 extends Form1040Details {
  taxYear: 2025;
  lines: Form1040Lines2025;
  /** Refund (positive) or amount owed (negative). */
  refundOrOwed: number;
}

export interface Form1040Result2026 extends Form1040Details {
  taxYear: 2026;
  lines: Form1040Lines2026;
  schedule3A: Schedule3AResult;
  /** Refund (positive) or amount owed (negative) for each Schedule 3-A result. */
  refundOrOwed: { creditsPaidOut: number; creditsNotPaidOut: number };
}

const SENIOR_AGE = 65;
/** IRC 32(c)(3) and Publication 596, Rule 8. */
const EIC_CHILD_AGE_EXCLUSIVE = 19;
const EIC_STUDENT_AGE_EXCLUSIVE = 24;
/** IRC 32(c)(1)(A)(ii) and Publication 596, Rule 11: at least 25 but under 65. */
const EIC_NO_CHILD_MINIMUM_AGE = 25;
const EIC_NO_CHILD_AGE_EXCLUSIVE = 65;
const MAXIMUM_EIC_CHILDREN = 3;
const MAXIMUM_AGE = 120;
/** Form 8863, lines 6 and 17: the phaseout fraction is rounded to at least three places. */
const EDUCATION_FRACTION_PLACES = 1_000;
/** Form 8863, lines 11 and 12: 20% of up to $10,000 per return. */
const LIFETIME_LEARNING_EXPENSE_LIMIT = 10_000;
const LIFETIME_LEARNING_RATE = 0.2;
const CENTS = 100;
const PERCENT = 100;

/** Rounds to the nearest dollar, one half up, without the usual floating point slip. */
const roundDollars = (value: number): number => Math.floor(Number((value + 0.5).toFixed(6)));

const dollars = (cents: number | undefined): number => form1040WholeDollars(cents ?? 0);

function assertPerson(person: Form1040Person, name: string): void {
  if (!Number.isInteger(person.age) || person.age < 0 || person.age > MAXIMUM_AGE) {
    throw new RangeError(`${name} age must be a whole number from 0 to ${MAXIMUM_AGE}.`);
  }
}

function assertInput(input: Form1040Input): void {
  const money = [
    input.wages,
    input.investmentIncome,
    input.otherIncome,
    input.selfEmploymentIncome,
    input.businessExpenses,
    input.socialSecurityAndMedicareWithheld,
    input.federalWithholding,
    input.qualifiedEducationExpenses,
    input.socialSecurityBenefits,
    input.taxExemptInterest,
    input.educatorExpenses,
    input.hsaContributions,
    input.employerHsaContributions,
    input.traditionalIraContributions,
    input.studentLoanInterestPaid,
    input.childCareExpenses,
    input.spouseEarnedIncome,
    input.employerDependentCareBenefits,
    input.aca1095A?.enrollmentPremium,
    input.aca1095A?.slcspPremium,
    input.aca1095A?.advancePtc,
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
function selfEmployment(taxYear: Form1040LineYear, netProfit: number, wages: number) {
  const rules = getFederalSelfEmploymentTax(taxYear);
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
function standardDeduction(taxYear: Form1040LineYear, input: Form1040Input, filers: readonly Form1040Person[]): number {
  const policyStatus = {
    single: 'single',
    head_of_household: 'head_of_household',
    married_joint: 'married_filing_jointly',
    married_separate: 'married_filing_separately',
  }[input.filingStatus];
  const extra = getFederalAdditionalStandardDeduction(taxYear);
  const unmarried = input.filingStatus === 'single' || input.filingStatus === 'head_of_household';
  const boxes = filers.reduce(
    (count, person) => count + Number(person.age >= SENIOR_AGE) + Number(Boolean(person.isBlind)),
    0,
  );
  return (
    getFederalIncomeTaxStandardDeduction(taxYear, policyStatus) +
    boxes * (unmarried ? extra.unmarried : extra.married)
  );
}

/** Schedule 1-A, Part V. A married filer must file jointly. */
function seniorDeduction(
  taxYear: Form1040LineYear,
  input: Form1040Input,
  filers: readonly Form1040Person[],
  agi: number,
): number {
  const rules = getFederalSeniorDeduction(taxYear);
  if (input.filingStatus === 'married_separate') return 0;
  const start = rules.phaseoutStart[input.filingStatus === 'married_joint' ? 'joint' : 'other'];
  const reduction = roundDollars(Math.max(0, agi - start) * rules.phaseoutRate);
  const each = Math.max(0, rules.perPerson - reduction);
  return each * filers.filter(person => person.age >= rules.minimumAge).length;
}

/** Form 8863. The refundable part is line 8. The rest is limited by tax. */
function educationCredits(taxYear: Form1040LineYear, input: Form1040Input, agi: number) {
  const none = { total: 0, nonrefundableBeforeLimit: 0, refundable: 0 };
  const expenses = dollars(input.qualifiedEducationExpenses);
  if (expenses === 0 || input.filingStatus === 'married_separate') return none;
  const group = input.filingStatus === 'married_joint' ? 'joint' : 'other';
  const phaseout = getFederalEducationCreditPhaseoutParameters(taxYear);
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
  const rules = getFederalAmericanOpportunityCreditParameters(taxYear);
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
  taxYear: Form1040LineYear,
  input: Form1040Input,
  filers: readonly Form1040Person[],
  children: number,
  earnedIncome: number,
  agi: number,
  minimumAge = EIC_NO_CHILD_MINIMUM_AGE,
): number {
  if (input.filingStatus === 'married_separate' || earnedIncome < 1) return 0;
  if (dollars(input.investmentIncome) > getFederalEitcInvestmentIncomeLimit(taxYear)) return 0;
  const ageTestMet = filers.some(
    person => person.age >= minimumAge && person.age < EIC_NO_CHILD_AGE_EXCLUSIVE,
  );
  if (children === 0 && !ageTestMet) return 0;
  const range = input.filingStatus === 'married_joint' ? 'joint' : 'other';
  const rules = getFederalEitcParameters(taxYear)[Math.min(children, MAXIMUM_EIC_CHILDREN)]!;
  const agiCredit = earnedIncomeCreditTableAmount(Math.max(0, agi), rules, range);
  if (agi >= rules.phaseOutEnd[range]) return 0;
  const earnedCredit = earnedIncomeCreditTableAmount(earnedIncome, rules, range);
  if (agi === earnedIncome || agi < rules.phaseOutStart[range]) return earnedCredit;
  return Math.min(earnedCredit, agiCredit);
}

/** Schedule 8812: line 19 (against income tax) and line 28 (additional child tax credit). */
function childTaxCredits(taxYear: Form1040LineYear, facts: {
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
  const rules = getFederalChildTaxCreditParameters(taxYear);
  const refundRules = getFederalRefundableCtcEarnedIncomeParameters(taxYear);
  const line8 =
    facts.children * rules.perChild + facts.otherDependents * getFederalOtherDependentCredit(taxYear);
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

const isEicChild = (dependent: Form1040Dependent): boolean =>
  dependent.relationship === 'child' &&
  (dependent.age < EIC_CHILD_AGE_EXCLUSIVE ||
    (dependent.age < EIC_STUDENT_AGE_EXCLUSIVE && Boolean(dependent.fullTimeStudent)) ||
    Boolean(dependent.permanentlyDisabled));

/** Everything up to the refundable credits, which both years figure the same way. */
function figureLines(taxYear: Form1040LineYear, input: Form1040Input) {
  assertInput(input);
  const joint = input.filingStatus === 'married_joint';
  const filers = joint ? [input.taxpayer, input.spouse!] : [input.taxpayer];
  const checks: string[] = [];

  const gross = dollars(input.selfEmploymentIncome);
  const expenses = dollars(input.businessExpenses);
  const netProfit = gross - expenses;
  const line1z = dollars(input.wages);
  const baseOtherIncome = dollars(input.investmentIncome) + dollars(input.otherIncome);
  const line8 = netProfit;
  const selfEmploymentTax = selfEmployment(taxYear, netProfit, line1z);
  const earnedIncome = line1z + netProfit - selfEmploymentTax.deductiblePart;

  const grossSsDollars = dollars(input.socialSecurityBenefits);
  const hasOtherAdjustments = Boolean(
    dollars(input.educatorExpenses) > 0 ||
      (input.hsaCoverageType && input.hsaCoverageType !== 'none') ||
      dollars(input.traditionalIraContributions) > 0 ||
      dollars(input.studentLoanInterestPaid) > 0,
  );
  const ssResult =
    grossSsDollars > 0
      ? calculateTaxableSocialSecurity({
          filingStatus: input.filingStatus,
          grossBenefitsDollars: grossSsDollars,
          otherIncomeBeforeSocialSecurityDollars: line1z + baseOtherIncome + line8,
          taxExemptInterestDollars: dollars(input.taxExemptInterest),
          adjustmentsBeforeSocialSecurityDollars:
            selfEmploymentTax.deductiblePart +
            dollars(input.educatorExpenses) +
            dollars(input.traditionalIraContributions),
          livedApartAllYear: input.livedApartAllYear,
        })
      : null;
  const lines2bTo7a = baseOtherIncome + (ssResult?.taxableBenefitsDollars ?? 0);
  const line9 = line1z + lines2bTo7a + line8;

  const sched1Result = hasOtherAdjustments
    ? calculateSchedule1Adjustments({
        taxYear,
        filingStatus: input.filingStatus,
        taxpayerAge: input.taxpayer.age,
        spouseAge: input.spouse?.age,
        earnedIncomeDollars: Math.max(0, earnedIncome),
        modifiedAgiBeforeStudentLoanDollars: Math.max(0, line9 - selfEmploymentTax.deductiblePart),
        educatorExpensesDollars: dollars(input.educatorExpenses),
        hsaCoverageType: input.hsaCoverageType,
        hsaContributionsDollars: dollars(input.hsaContributions),
        employerHsaContributionsDollars: dollars(input.employerHsaContributions),
        selfEmploymentTaxDeductionDollars: selfEmploymentTax.deductiblePart,
        traditionalIraContributionsDollars: dollars(input.traditionalIraContributions),
        studentLoanInterestPaidDollars: dollars(input.studentLoanInterestPaid),
      })
    : null;
  const line10 = sched1Result ? sched1Result.totalAdjustments : selfEmploymentTax.deductiblePart;
  const line11a = line9 - line10;

  const line12e = standardDeduction(taxYear, input, filers);
  const line13a = seniorDeduction(taxYear, input, filers, line11a);
  const line14 = line12e + line13a;
  const line15 = Math.max(0, line11a - line14);
  const policyStatus = {
    single: 'single',
    head_of_household: 'head_of_household',
    married_joint: 'married_filing_jointly',
    married_separate: 'married_filing_separately',
  }[input.filingStatus];
  const line16 = regularIncomeTax(line15, getFederalIncomeTaxBrackets(taxYear, policyStatus));
  const line18 = line16;

  const childAge = getFederalChildTaxCreditParameters(taxYear).qualifyingChildAgeExclusive;
  const ctcChildren = input.dependents.filter(
    dependent => dependent.relationship === 'child' && dependent.age < childAge,
  ).length;
  const eicChildren = input.dependents.filter(isEicChild).length;
  const otherDependents = input.dependents.length - ctcChildren;

  const education = educationCredits(taxYear, input, line11a);
  const careExpensesDollars = dollars(input.childCareExpenses);
  const cdccResult =
    careExpensesDollars > 0
      ? calculateForm2441Credit({
          filingStatus: input.filingStatus,
          agiDollars: Math.max(0, line11a),
          qualifyingExpensesDollars: careExpensesDollars,
          // Form 2441 instructions: a qualifying person is a dependent child under
          // 13, or a dependent unable to care for themselves.
          qualifyingPersonsCount:
            input.childCareQualifyingPersons ??
            input.dependents.filter(dependent => dependent.age < 13 || Boolean(dependent.permanentlyDisabled)).length,
          taxpayerEarnedIncomeDollars: Math.max(0, earnedIncome),
          spouseEarnedIncomeDollars:
            input.spouseEarnedIncome === undefined ? undefined : dollars(input.spouseEarnedIncome),
          employerDependentCareBenefitsDollars: dollars(input.employerDependentCareBenefits),
        })
      : null;

  const acaResult = input.aca1095A
    ? calculateForm8962Ptc({
        taxYear,
        filingStatus: input.filingStatus,
        householdSize: filers.length + input.dependents.length,
        householdIncomeDollars: Math.max(0, line11a),
        stateCode: input.aca1095A.stateCode,
        enrollmentPremiumDollars: dollars(input.aca1095A.enrollmentPremium),
        slcspPremiumDollars: dollars(input.aca1095A.slcspPremium),
        advancePtcDollars: dollars(input.aca1095A.advancePtc),
      })
    : null;

  const line20 = Math.min(
    education.nonrefundableBeforeLimit + (cdccResult?.nonrefundableCreditBeforeLimitDollars ?? 0),
    line18,
  );
  const line27a = earnedIncomeCredit(taxYear, input, filers, eicChildren, earnedIncome, line11a);
  const child = childTaxCredits(taxYear, {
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
  const line23 = selfEmploymentTax.tax + (acaResult?.excessAptcRepaymentDollars ?? 0);
  const line24a = line22 + line23;
  const line25d = dollars(input.federalWithholding);
  const line28 = child.line28;
  const line29 = education.refundable;
  const netPtc = acaResult?.netPtcDollars ?? 0;
  const line32a = line27a + line28 + line29 + netPtc;

  if (sched1Result) checks.push(...sched1Result.checks);
  if (cdccResult) checks.push(...cdccResult.checks);
  if (acaResult) checks.push(...acaResult.checks);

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
      `Self-employment: the business income deduction (Form 1040, line ${taxYear === 2025 ? '13a' : '13b'}) is not included, so the tax shown can be too high.`,
    );
  }
  if (taxYear === 2026 && education.total > 0) {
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
  if (input.dependents.some(dependent => dependent.relationship === 'child' && !isEicChild(dependent))) {
    checks.push(
      'Earned income credit: a child aged 19 or older is not counted. A full-time student under 24, or a child who is permanently and totally disabled, can count. Check Publication 596, Rule 8.',
    );
  }
  checks.push(
    taxYear === 2025
      ? 'The app does not ask about tips, overtime or car loan interest (Schedule 1-A). Any of these can lower the tax.'
      : 'The app does not ask about tips, overtime, car loan interest (Schedule 1-A) or gifts to charity (line 12f). Any of these can lower the tax.',
  );

  const details: Form1040Details = {
    totals: {
      totalIncome: line9,
      adjustedGrossIncome: line11a,
      standardDeduction: line12e,
      seniorDeduction: line13a,
      taxableIncome: line15,
      incomeTax: line16,
      childAndDependentCredit: line19,
      educationCreditAgainstTax: line20,
      totalTax: line24a,
      federalWithholding: line25d,
      earnedIncomeCredit: line27a,
      additionalChildTaxCredit: line28,
      refundableCredits: line32a,
    },
    ...(gross > 0 ? { scheduleC: { gross, expenses, netProfit } } : {}),
    selfEmploymentTax,
    education,
    children: { childTaxCredit: ctcChildren, earnedIncomeCredit: eicChildren, otherDependents },
    ...(ssResult
      ? {
          socialSecurity: {
            grossBenefits: ssResult.grossBenefitsDollars,
            taxableBenefits: ssResult.taxableBenefitsDollars,
          },
        }
      : {}),
    ...(sched1Result
      ? {
          schedule1Adjustments: {
            educatorExpenses: sched1Result.educatorExpenses,
            hsaDeduction: sched1Result.hsaDeduction,
            selfEmploymentTaxDeduction: sched1Result.selfEmploymentTaxDeduction,
            iraDeduction: sched1Result.iraDeduction,
            studentLoanInterestDeduction: sched1Result.studentLoanInterestDeduction,
            totalAdjustments: sched1Result.totalAdjustments,
          },
        }
      : {}),
    ...(cdccResult
      ? {
          childCareCredit: {
            cappedExpensesDollars: cdccResult.cappedExpensesDollars,
            creditRatePercent: cdccResult.creditRatePercent,
            nonrefundableCreditBeforeLimitDollars: cdccResult.nonrefundableCreditBeforeLimitDollars,
          },
        }
      : {}),
    ...(acaResult
      ? {
          premiumTaxCredit: {
            fplDollars: acaResult.fplDollars,
            percentOfFpl: acaResult.percentOfFpl,
            applicableFigurePercent: acaResult.applicableFigurePercent,
            annualContributionDollars: acaResult.annualContributionDollars,
            totalPtcDollars: acaResult.totalPtcDollars,
            advancePtcDollars: acaResult.advancePtcDollars,
            netPtcDollars: acaResult.netPtcDollars,
            excessAptcRepaymentDollars: acaResult.excessAptcRepaymentDollars,
          },
        }
      : {}),
    earnedIncomeCreditAtAnyYoungerAge: earnedIncomeCredit(taxYear, input, filers, eicChildren, earnedIncome, line11a, 0),
    checks,
  };
  return {
    details,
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
    },
  };
}

export function calculateForm1040For2025(input: Form1040Input): Form1040Result2025 {
  const { details, lines } = figureLines(2025, input);
  // The 2025 form puts these three amounts on lines 13b, 24 and 32.
  const { line13a: line13b, line24a: line24, line32a: line32, ...sameLines } = lines;
  const line33 = lines.line25d + line32;
  const difference = line33 - line24;
  return {
    ...details,
    taxYear: 2025,
    lines: {
      ...sameLines,
      line13b,
      line24,
      line32,
      line33,
      line34: Math.max(0, difference),
      line37: Math.max(0, -difference),
    },
    refundOrOwed: difference,
  };
}

export function calculateForm1040For2026(input: Form1040Input2026): Form1040Result2026 {
  const { details, lines } = figureLines(2026, input);
  const { line24a, line25d, line32a } = lines;
  const schedule3A = calculateSchedule3A({
    line32a,
    line31: details.premiumTaxCredit?.netPtcDollars ?? 0,
    line24a,
    schedule2Line20: 0,
    ruleInForce: input.refundedCreditRuleInForce,
    answer: input.refundedCreditAnswer,
  });
  const balance = (line32b: number): number => line25d + line32a - line32b - line24a;
  const line32b = schedule3A.line32b;
  const line32c = line32b === null ? null : line32a - line32b;
  const difference = line32b === null ? null : balance(line32b);
  return {
    ...details,
    taxYear: 2026,
    lines: {
      ...lines,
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
  };
}
