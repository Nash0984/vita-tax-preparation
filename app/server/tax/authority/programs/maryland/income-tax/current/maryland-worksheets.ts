import {z} from 'zod';
import {
  getIncomeTaxPolicyValue,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';

const rate = z.number().finite().min(0).max(1);
const threshold = z.number().finite().nonnegative();
const bracket = z.object({upperLimit: threshold.nullable(), rate});
const brackets = z
  .array(bracket)
  .min(1)
  .refine(
    values =>
      values.at(-1)?.upperLimit === null &&
      values
        .slice(0, -1)
        .every(
          (value, index) =>
            value.upperLimit !== null &&
            (index === 0 || value.upperLimit > values[index - 1].upperLimit!),
        ),
    'Bracket limits must increase and end with an unbounded bracket.',
  );
const filingSchedules = z.object({other: brackets, jointOrHead: brackets});
const deduction = z
  .object({rate, minimum: threshold, maximum: threshold})
  .refine(value => value.minimum <= value.maximum);
const exemptionSchedule = z
  .array(z.object({upperLimit: threshold.nullable(), amount: threshold}))
  .min(1)
  .refine(values => values.at(-1)?.upperLimit === null);
const worksheetSchema = z
  .object({
    standardDeduction: z.object({other: deduction, jointOrHead: deduction}),
    personalExemptions: z.object({
      other: exemptionSchedule,
      jointOrHead: exemptionSchedule,
    }),
    /** Form 502, exemptions line B: per filer, once for age 65 or older and once for blindness. */
    ageOrBlindExemption: threshold.optional(),
    eitc: z.object({
      stateNonrefundableRate: rate,
      stateRefundableRate: rate,
      unmarriedChildlessRate: rate,
      localRateMultiplier: z.number().finite().positive(),
    }),
    countyFlatRates: z.record(z.string(), rate),
    anneArundel: filingSchedules.extend({creditRate: rate}),
    frederick: filingSchedules,
  })
  .strict();

export type MarylandFilingStatus =
  'single' | 'married_joint' | 'married_separate' | 'head_of_household';

const publishedStateTableSchema = z
  .object({
    state: z
      .array(
        z.tuple([
          z.number().int().safe().nonnegative(),
          z.number().int().safe().positive(),
          z.number().int().safe().nonnegative(),
        ]),
      )
      .min(1)
      .refine(
        rows =>
          rows[0][0] === 0 &&
          rows.every(
            (row, index) =>
              row[1] > row[0] &&
              (index === 0 || row[0] === rows[index - 1][1]) &&
              Number.isSafeInteger(row[2] * 100),
          ),
        'Published income intervals must be contiguous, ordered, and nonempty.',
      ),
  })
  .strict();

/**
 * Form 502 uses its published tax table within the table's income range.
 * Outside that range, its separate computation worksheet supplies the tax.
 */
export function getMarylandPublishedStateTaxCents(
  taxableIncomeCents: number,
  taxYear: number,
): number | undefined {
  assertMoney(taxableIncomeCents);
  const key = `maryland.income_tax.state_tax_table.${taxYear}`;
  const result = publishedStateTableSchema.safeParse(
    getIncomeTaxPolicyValue(
      key,
      'MD',
      taxYear,
      'USD lower inclusive, upper exclusive, published tax',
    ),
  );
  if (!result.success) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'MD', asOfDate: `${taxYear}-12-31`},
      'invalid',
    );
  }
  const rows = result.data.state;
  const upperExclusive = rows[rows.length - 1][1];
  if (taxableIncomeCents >= upperExclusive * 100) return undefined;
  const row = rows.find(
    ([lower, upper]) =>
      taxableIncomeCents >= lower * 100 && taxableIncomeCents < upper * 100,
  );
  if (!row) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'MD', asOfDate: `${taxYear}-12-31`},
      'missing',
    );
  }
  return row[2] * 100;
}

function filingGroup(status: MarylandFilingStatus) {
  switch (status) {
    case 'married_joint':
    case 'head_of_household':
      return 'jointOrHead';
    case 'single':
    case 'married_separate':
      return 'other';
    default:
      throw new RangeError('Unsupported Maryland filing status.');
  }
}

function assertMoney(value: number, nonnegative = true) {
  if (!Number.isSafeInteger(value) || (nonnegative && value < 0)) {
    throw new RangeError(
      'Money must be integer cents within the safe arithmetic range.',
    );
  }
}

function assertCount(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Household counts must be nonnegative integers.');
  }
}

function parameters(year: number) {
  const key = `maryland.income_tax.resident_worksheets.${year}`;
  const result = worksheetSchema.safeParse(
    getIncomeTaxPolicyValue(
      key,
      'MD',
      year,
      'USD thresholds and decimal rates',
    ),
  );
  if (!result.success) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'MD', asOfDate: `${year}-12-31`},
      'invalid',
    );
  }
  return result.data;
}

export function calculateMarylandTaxableIncome(input: {
  federalAgiCents: number;
  /** Form 502 subtractions, such as line 11 (Social Security in federal AGI). */
  subtractionsCents?: number;
  filingStatus: MarylandFilingStatus;
  dependents: number;
  /** Boxes checked for the filers: age 65 or older, and blind. */
  filerAgeOrBlindBoxes?: number;
  /** Each of these dependents counts twice. */
  dependents65OrOlder?: number;
  taxYear: number;
}) {
  const boxes = input.filerAgeOrBlindBoxes ?? 0;
  const olderDependents = input.dependents65OrOlder ?? 0;
  assertMoney(input.federalAgiCents, false);
  const subtractionsCents = input.subtractionsCents ?? 0;
  assertMoney(subtractionsCents);
  // Maryland AGI is federal AGI less the subtractions. The exemption chart reads
  // federal AGI (2025 resident booklet, instruction 10A); the rest reads Maryland AGI.
  const marylandAgiCents = Math.max(0, input.federalAgiCents - subtractionsCents);
  [input.dependents, boxes, olderDependents].forEach(assertCount);
  const policy = parameters(input.taxYear);
  const group = filingGroup(input.filingStatus);
  const schedule = policy.standardDeduction[group];
  const deductionCents = Math.round(
    Math.min(
      schedule.maximum * 100,
      Math.max(schedule.minimum * 100, marylandAgiCents * schedule.rate),
    ),
  );
  const exemption = policy.personalExemptions[group].find(
    row =>
      row.upperLimit === null || input.federalAgiCents <= row.upperLimit * 100,
  )!;
  const filerCount = input.filingStatus === 'married_joint' ? 2 : 1;
  const exemptionCents =
    (filerCount + input.dependents + olderDependents) * exemption.amount * 100 +
    boxes * (policy.ageOrBlindExemption ?? 0) * 100;
  return {
    deductionCents,
    exemptionCents,
    taxableIncomeCents: Math.max(
      0,
      marylandAgiCents - deductionCents - exemptionCents,
    ),
  };
}

export function calculateMarylandCountyTax(input: {
  taxableIncomeCents: number;
  county: string;
  filingStatus: MarylandFilingStatus;
  taxYear: number;
}) {
  assertMoney(input.taxableIncomeCents);
  const policy = parameters(input.taxYear);
  const group = filingGroup(input.filingStatus);
  const county = input.county.trim().toLowerCase();
  let taxCents: number;
  let creditRate: number;
  if (county === 'anne_arundel') {
    let lower = 0;
    let tax = 0;
    for (const row of policy.anneArundel[group]) {
      const upper = row.upperLimit === null ? Infinity : row.upperLimit * 100;
      tax +=
        Math.max(0, Math.min(input.taxableIncomeCents, upper) - lower) *
        row.rate;
      lower = upper;
    }
    taxCents = Math.round(tax);
    creditRate = policy.anneArundel.creditRate;
  } else {
    const selectedRate =
      county === 'frederick'
        ? policy.frederick[group].find(
            row =>
              row.upperLimit === null ||
              input.taxableIncomeCents <= row.upperLimit * 100,
          )?.rate
        : policy.countyFlatRates[county];
    if (selectedRate === undefined) {
      throw new ManualReviewRequiredError(
        {
          key: `maryland.local_income_tax.schedule.${county}.${input.taxYear}`,
          jurisdictionCode: 'MD',
          asOfDate: `${input.taxYear}-12-31`,
        },
        'missing',
      );
    }
    taxCents = Math.round(input.taxableIncomeCents * selectedRate);
    creditRate = selectedRate;
  }
  return {taxCents, creditRate};
}

/** Instructions 18A/18A.1, 19B, and 21A: keep nonrefundable credits separate. */
export function calculateMarylandEitc(input: {
  federalEitcCents: number;
  stateTaxCents: number;
  countyTaxCents: number;
  countyCreditRate: number;
  qualifyingChildren: number;
  filingStatus: MarylandFilingStatus;
  taxYear: number;
}) {
  assertMoney(input.federalEitcCents);
  assertMoney(input.stateTaxCents);
  assertMoney(input.countyTaxCents);
  assertCount(input.qualifyingChildren);
  filingGroup(input.filingStatus);
  if (
    !Number.isFinite(input.countyCreditRate) ||
    input.countyCreditRate < 0 ||
    input.countyCreditRate > 1
  ) {
    throw new RangeError('County credit rate must be a finite decimal rate.');
  }
  const policy = parameters(input.taxYear).eitc;
  const unmarriedChildless =
    input.qualifyingChildren === 0 &&
    (input.filingStatus === 'single' ||
      input.filingStatus === 'head_of_household');
  const stateRate = unmarriedChildless
    ? policy.unmarriedChildlessRate
    : policy.stateNonrefundableRate;
  const refundableRate = unmarriedChildless
    ? policy.unmarriedChildlessRate
    : policy.stateRefundableRate;
  const nonrefundableStateCents = Math.min(
    input.stateTaxCents,
    Math.round(input.federalEitcCents * stateRate),
  );
  const refundableStateCents = Math.max(
    0,
    Math.round(input.federalEitcCents * refundableRate) - input.stateTaxCents,
  );
  const nonrefundableLocalCents = Math.min(
    input.countyTaxCents,
    Math.round(
      input.federalEitcCents *
        input.countyCreditRate *
        policy.localRateMultiplier,
    ),
  );
  return {
    nonrefundableStateCents,
    refundableStateCents,
    nonrefundableLocalCents,
  };
}
