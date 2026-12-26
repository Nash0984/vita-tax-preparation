import assert from 'node:assert/strict';
import test from 'node:test';
import './policyParameterIdentity.test';
import {
  getFederalAdditionalStandardDeduction,
  getFederalAmericanOpportunityCreditParameters,
  getFederalEitcInvestmentIncomeLimit,
  getFederalOtherDependentCredit,
  getFederalSelfEmploymentTax,
  getFederalSeniorDeduction,
  getFederalSnapIncomeLimitPercent,
  getFederalSnapMonthlyIncomeLimits,
  getFederalSnapMaximumAllotment,
  getFederalSnapResourceLimit,
  getFederalSnapScalarAmount,
  getFederalSnapStandardDeduction,
  getFederalIncomeTaxBrackets,
  getFederalIncomeTaxStandardDeduction,
  getFederalIncomeTaxFilingRequirements,
  getFederalAmtParameters,
  getFederalChildTaxCreditParameters,
  getFederalRefundableCtcEarnedIncomeParameters,
  getFederalEitcParameters,
  getMarylandEitcParameters,
  getStateIncomeTaxBrackets,
  getIncomeTaxPolicyValue,
  getIncomeTaxPolicyValueAsOfDate,
  getFederalSsiBenefitRate,
  getFederalSsiIncomeExclusion,
  getFederalSsiResourceLimit,
  getFederalPovertyLevel,
  getFederalPovertyGuidelineScope,
  getNewYorkSnapGrossIncomeLimitPercent,
  ManualReviewRequiredError,
  resolveFederalPolicyParameter,
  resolveNewYorkSnapPolicyParameter,
  resolvePolicyParameter,
  versionedPolicyParameterDocumentSchema,
  type VersionedPolicyParameter,
} from './index';
import federalBenefitParameterData from './data/federal-benefit-parameters.json';
import incomeTaxParameterData from './data/income-tax-parameters.json';
import newYorkSnapParameterData from './data/new-york-snap-parameters.json';

const base: VersionedPolicyParameter = {
  key: 'test.value',
  jurisdictionCode: 'US',
  value: 42,
  unit: 'USD',
  effectiveFrom: '2026-01-01',
  effectiveThrough: '2026-12-31',
  status: 'approved',
  citation: 'Primary authority',
  sourceUrl: 'https://example.gov/policy',
};

test('policy data document validates as versioned source data', () => {
  assert.equal(
    versionedPolicyParameterDocumentSchema.parse(federalBenefitParameterData)
      .parameters.length > 0,
    true,
  );
});

test('independent calculation instances cannot mutate another instance policy data', () => {
  const original = getFederalEitcParameters(2025)[0]!.maxCredit;
  const firstCalculation = getFederalEitcParameters(2025);
  firstCalculation[0]!.maxCredit = -1;
  assert.equal(getFederalEitcParameters(2025)[0]!.maxCredit, original);

  const firstBrackets = getFederalIncomeTaxBrackets(2025, 'single');
  firstBrackets[0].rate = 0;
  assert.equal(getFederalIncomeTaxBrackets(2025, 'single')[0].rate, 0.1);
});

test('income-tax policy document validates as versioned source data', () => {
  assert.equal(
    versionedPolicyParameterDocumentSchema.parse(incomeTaxParameterData)
      .parameters.length > 0,
    true,
  );
});

test('Maryland EITC export rates share the exact tax-year calculation authority', () => {
  for (const taxYear of [2024, 2025]) {
    assert.deepEqual(getMarylandEitcParameters(taxYear), {
      stateNonrefundableRate: 0.5,
      stateRefundableRate: 0.45,
      unmarriedChildlessRate: 1,
      localRateMultiplier: 10,
    });
  }
  assert.throws(() => getMarylandEitcParameters(2026), ManualReviewRequiredError);
});

test('New York SNAP thresholds are separate, effective-dated jurisdiction parameters', () => {
  assert.equal(
    versionedPolicyParameterDocumentSchema.parse(newYorkSnapParameterData)
      .parameters.length,
    2,
  );
  const asOfDate = '2026-10-21';
  for (const jurisdictionCode of ['NY', 'NYC'] as const) {
    assert.equal(
      getNewYorkSnapGrossIncomeLimitPercent(
        jurisdictionCode,
        'elderly_disabled_or_dependent_care',
        asOfDate,
      ),
      200,
    );
    assert.equal(
      getNewYorkSnapGrossIncomeLimitPercent(
        jurisdictionCode,
        'earned_income',
        asOfDate,
      ),
      150,
    );
    assert.equal(
      getNewYorkSnapGrossIncomeLimitPercent(
        jurisdictionCode,
        'other',
        asOfDate,
      ),
      130,
    );
  }
  assert.notStrictEqual(
    resolveNewYorkSnapPolicyParameter({
      key: 'snap.bbce.gross_income_limit_percent_fpl_by_household_type',
      jurisdictionCode: 'NY',
      asOfDate,
    }),
    resolveNewYorkSnapPolicyParameter({
      key: 'snap.bbce.gross_income_limit_percent_fpl_by_household_type',
      jurisdictionCode: 'NYC',
      asOfDate,
    }),
  );
  assert.throws(
    () => getNewYorkSnapGrossIncomeLimitPercent('NYC', 'other', '2027-10-01'),
    ManualReviewRequiredError,
  );
});

test('federal tax tables resolve by filing status and fail closed for unsupported years', () => {
  assert.equal(getFederalIncomeTaxStandardDeduction(2025, 'single'), 15750);
  assert.equal(
    getFederalIncomeTaxStandardDeduction(2026, 'married_filing_jointly'),
    32200,
  );
  assert.deepEqual(
    getFederalIncomeTaxBrackets(2025, 'married_filing_separately').at(-1),
    {upperLimit: null, rate: 0.37},
  );
  assert.equal(
    getFederalIncomeTaxBrackets(2024, 'single')[0]?.upperLimit,
    11600,
  );
  assert.throws(
    () => getFederalIncomeTaxBrackets(2023, 'single'),
    ManualReviewRequiredError,
  );
});

test('federal filing requirements resolve by exact tax year and preserve IRS source', () => {
  assert.deepEqual(getFederalIncomeTaxFilingRequirements(2025), {
    taxYear: 2025,
    thresholds: {
      single_under65: 15750,
      single_65plus: 17750,
      hoh_under65: 23625,
      hoh_65plus: 25625,
      mfj_both_under65: 31500,
      mfj_one_65plus: 33100,
      mfj_both_65plus: 34700,
      qss_under65: 31500,
      qss_65plus: 33100,
      mfs_spouse_itemizes: 5,
    },
    citation:
      'IRS Publication 501 (2025), Table 1, 2025 Filing Requirements Chart for Most Taxpayers',
    sourceUrl:
      'https://www.irs.gov/publications/p501#en_US_2025_publink1000270109',
  });
  assert.throws(
    () => getFederalIncomeTaxFilingRequirements(2026),
    ManualReviewRequiredError,
  );
});

test('federal AMT parameters resolve by filing status and fail closed when missing', () => {
  assert.deepEqual(getFederalAmtParameters(2025, 'single'), {
    exemptionAmount: 88100,
    rateThreshold: 239100,
  });
  assert.deepEqual(getFederalAmtParameters(2025, 'married_filing_separately'), {
    exemptionAmount: 68500,
    rateThreshold: 119550,
  });
  assert.throws(
    () => getFederalAmtParameters(2025, 'unrecognized_status'),
    ManualReviewRequiredError,
  );
  assert.throws(
    () => getFederalAmtParameters(2024, 'single'),
    ManualReviewRequiredError,
  );
});

test('federal CTC and EITC parameters match IRS tax-year tables', () => {
  assert.equal(getFederalChildTaxCreditParameters(2025).perChild, 2200);
  assert.equal(
    getFederalChildTaxCreditParameters(2025).qualifyingChildAgeExclusive,
    17,
  );
  assert.equal(
    getFederalChildTaxCreditParameters(2025).refundablePerChild,
    1700,
  );
  assert.equal(getFederalEitcParameters(2025)[3].maxCredit, 8046);
  assert.equal(getFederalEitcParameters(2025)[2].earnedIncomeLimit, 17880);
  assert.equal(getFederalEitcParameters(2026)[3].maxCredit, 8231);
  assert.equal(getFederalEitcParameters(2024)[3].maxCredit, 7830);
  assert.equal(getFederalEitcParameters(2024)[3].earnedIncomeLimit, 17400);
  assert.throws(
    () => getFederalEitcParameters(2023),
    ManualReviewRequiredError,
  );
});

test('refundable CTC earned-income limit is a sourced parameter that is marked unverified', () => {
  for (const year of [2024, 2025]) {
    const limit = getFederalRefundableCtcEarnedIncomeParameters(year);
    assert.equal(limit.earnedIncomeThreshold, 2500);
    assert.equal(limit.rate, 0.15);
    assert.equal(limit.alternativeTestMinimumChildren, 3);
    assert.equal(limit.reviewStatus, 'unverified');
  }
  assert.match(
    getFederalRefundableCtcEarnedIncomeParameters(2025).sourceUrl,
    /^https:\/\/www\.irs\.gov\/instructions\/i1040s8$/,
  );
  const record = incomeTaxParameterData.parameters.find(
    p => p.key === 'federal.income_tax.ctc.refundable_earned_income.2025',
  );
  assert.match(record?.sourceEvidence?.documentSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.ok(
    record?.sourceEvidence?.supportingQuotes.some(q => q.includes('15% (0.15)')),
  );
  assert.ok(
    record?.sourceEvidence?.supportingQuotes.some(q => q.includes('$2,500')),
  );
  // No guessed values for years without a fetched IRS document.
  assert.throws(
    () => getFederalRefundableCtcEarnedIncomeParameters(2027),
    ManualReviewRequiredError,
  );
  assert.throws(
    () => getFederalRefundableCtcEarnedIncomeParameters(2023),
    ManualReviewRequiredError,
  );
});

test('Maryland filing brackets are status-specific and tax-year bounded', () => {
  const single = getStateIncomeTaxBrackets('MD', 2025, 'single');
  const joint = getStateIncomeTaxBrackets('MD', 2025, 'married_filing_jointly');
  assert.equal(single.at(-1)?.rate, 0.065);
  assert.notDeepEqual(single, joint);
  assert.throws(
    () => getStateIncomeTaxBrackets('MD', 2026, 'single'),
    ManualReviewRequiredError,
  );
});

test('income-tax lookups reject a missing filing policy value instead of substituting', () => {
  assert.throws(
    () =>
      getIncomeTaxPolicyValue(
        'federal.income_tax.standard_deduction.2023',
        'US',
        2023,
        'USD per tax year and filing status',
      ),
    ManualReviewRequiredError,
  );
});

test('income-tax lookups resolve subannual rates at their exact effective date', () => {
  assert.equal(
    getIncomeTaxPolicyValueAsOfDate<number>(
      'philadelphia.wage_tax.resident_rate',
      'PHL',
      '2025-06-30',
      'decimal rate',
    ),
    0.0375,
  );
  assert.equal(
    getIncomeTaxPolicyValueAsOfDate<number>(
      'philadelphia.wage_tax.resident_rate',
      'PHL',
      '2025-07-01',
      'decimal rate',
    ),
    0.0374,
  );
});

test('invalid calendar dates are rejected instead of being normalized', () => {
  assert.throws(() =>
    versionedPolicyParameterDocumentSchema.parse({
      schemaVersion: 1,
      ownerApprovedTier: 0,
      jurisdictionAliases: {},
      parameters: [{...base, effectiveFrom: '2026-02-30'}],
    }),
  );
  assert.throws(
    () =>
      resolvePolicyParameter([base], {
        key: 'test.value',
        jurisdictionCode: 'US',
        asOfDate: '2026-02-30',
      }),
    ManualReviewRequiredError,
  );
});

test('resolves only the exact approved jurisdiction and effective date', () => {
  const result = resolvePolicyParameter([base], {
    key: 'test.value',
    jurisdictionCode: 'us',
    asOfDate: '2026-06-01',
  });
  assert.equal(result.value, 42);
});

test('expired, pending, or missing rows require manual review', () => {
  for (const record of [
    {...base, effectiveThrough: '2026-05-31'},
    {...base, status: 'pending' as const},
  ]) {
    assert.throws(
      () =>
        resolvePolicyParameter([record], {
          key: 'test.value',
          jurisdictionCode: 'US',
          asOfDate: '2026-06-01',
        }),
      ManualReviewRequiredError,
    );
  }
});

test('duplicate approved rows at the same scope require manual review', () => {
  assert.throws(
    () =>
      resolvePolicyParameter([base, base], {
        key: 'test.value',
        jurisdictionCode: 'US',
        asOfDate: '2026-06-01',
      }),
    ManualReviewRequiredError,
  );
});

test('federal catalog resolves FY2027 allotments only during their effective year', () => {
  const result = resolveFederalPolicyParameter({
    key: 'snap.maximum_monthly_allotments',
    jurisdictionCode: 'US',
    asOfDate: '2026-10-01',
  });
  assert.deepEqual(
    (result.value as {householdSizesOneToEight: number[]})
      .householdSizesOneToEight,
    [306, 562, 808, 1023, 1217, 1463, 1616, 1841],
  );
  assert.throws(
    () =>
      resolveFederalPolicyParameter({
        key: 'snap.maximum_monthly_allotments',
        jurisdictionCode: 'US',
        asOfDate: '2027-10-01',
      }),
    ManualReviewRequiredError,
  );
});

test('federal poverty values use exact source geography and effective dates', () => {
  for (const jurisdictionCode of ['US', 'AK', 'HI']) {
    const previous = resolveFederalPolicyParameter({
      key: 'fpl.annual.household_guideline',
      jurisdictionCode,
      asOfDate: '2026-01-12',
    });
    const current = resolveFederalPolicyParameter({
      key: 'fpl.annual.household_guideline',
      jurisdictionCode,
      asOfDate: '2026-01-13',
    });
    assert.equal(previous.effectiveThrough, '2026-01-12');
    assert.equal(current.effectiveFrom, '2026-01-13');
    assert.equal(
      current.sourceEvidence?.documentSha256,
      'c47bed7fea7f8714c3fa817c25f8005ac23699befa2e72ff0eb8c4e9ceebc822',
    );
  }
  assert.equal(getFederalPovertyLevel(1, 'US', '2026-06-01'), 15960);
  assert.equal(getFederalPovertyLevel(1, 'AK', '2026-06-01'), 19950);
  assert.equal(getFederalPovertyLevel(1, 'HI', '2026-06-01'), 18360);
  assert.equal(getFederalPovertyLevel(9, 'US', '2026-06-01'), 61400);
  assert.throws(
    () => getFederalPovertyLevel(1, 'MD', '2026-06-01'),
    ManualReviewRequiredError,
  );
  assert.equal(getFederalPovertyGuidelineScope('MD'), 'US');
  assert.equal(getFederalPovertyGuidelineScope('NYC'), 'US');
  assert.equal(getFederalPovertyGuidelineScope('AK'), 'AK');
  assert.equal(getFederalPovertyGuidelineScope('PR'), null);
});

test('federal SNAP each-additional-person amounts match the FNS COLA memos', () => {
  // FNS FY 2026 COLA memo (August 14, 2025): 8 people $1,789; each additional person $218.
  assert.equal(getFederalSnapMaximumAllotment(8, 'US', '2026-09-30'), 1789);
  assert.equal(getFederalSnapMaximumAllotment(9, 'US', '2026-09-30'), 1789 + 218);
  assert.equal(getFederalSnapMaximumAllotment(10, 'US', '2025-10-01'), 1789 + 2 * 218);
});

test('federal SNAP lookups do not inherit policy values through state aliases', () => {
  assert.equal(getFederalPovertyLevel(1, 'AK', '2026-06-01'), 19950);
  assert.equal(getFederalSnapMaximumAllotment(1, 'US', '2026-10-01'), 306);
  assert.throws(
    () => getFederalSnapMaximumAllotment(1, 'MD', '2026-10-01'),
    ManualReviewRequiredError,
  );
  assert.throws(
    () => getFederalSnapMaximumAllotment(1, 'AK', '2026-10-01'),
    ManualReviewRequiredError,
  );
});

test('federal shelter deduction percentage is resolved from effective policy data', () => {
  assert.equal(
    getFederalSnapScalarAmount(
      'snap.excess_shelter_deduction_income_percent',
      'US',
      '2026-10-21',
    ),
    50,
  );
});

test('2025 HHS Alaska and Hawaii tables use their published values, not multipliers', () => {
  assert.equal(getFederalPovertyLevel(1, 'AK', '2025-06-01'), 19550);
  assert.equal(getFederalPovertyLevel(2, 'AK', '2025-06-01'), 26430);
  assert.equal(getFederalPovertyLevel(1, 'HI', '2025-06-01'), 17990);
  assert.equal(getFederalPovertyLevel(2, 'HI', '2025-06-01'), 24320);
});

test('SNAP lookups return exact dated deductions, allotments, limits, and resources', () => {
  assert.equal(getFederalSnapMaximumAllotment(1, 'US', '2025-09-30'), 292);
  assert.equal(getFederalSnapMaximumAllotment(1, 'US', '2025-10-01'), 298);
  assert.equal(getFederalSnapMaximumAllotment(9, 'US', '2026-10-01'), 2066);
  assert.equal(getFederalSnapStandardDeduction(6, 'US', '2025-09-30'), 291);
  assert.equal(getFederalSnapStandardDeduction(6, 'US', '2025-10-01'), 299);
  assert.equal(getFederalSnapStandardDeduction(6, 'US', '2026-10-01'), 308);
  assert.equal(
    getFederalSnapIncomeLimitPercent('gross', 'US', '2026-09-30'),
    130,
  );
  assert.equal(
    getFederalSnapIncomeLimitPercent('net', 'US', '2026-10-01'),
    100,
  );
  assert.equal(getFederalSnapResourceLimit(true, 'US', '2026-09-30'), 4500);
  assert.equal(getFederalSnapResourceLimit(true, 'US', '2026-10-01'), 4750);
  assert.equal(
    getFederalSnapScalarAmount(
      'snap.minimum_monthly_allotment',
      'US',
      '2026-10-01',
    ),
    25,
  );
  assert.throws(
    () =>
      getFederalSnapScalarAmount(
        'snap.minimum_monthly_allotment',
        'US',
        '2027-10-01',
      ),
    ManualReviewRequiredError,
  );
});

test('SNAP monthly income limits match USDA FY2027 tables by jurisdiction', () => {
  assert.deepEqual(getFederalSnapMonthlyIncomeLimits(1, 'US', '2026-10-01'), {
    grossMonthlyDollars: 1729,
    netMonthlyDollars: 1330,
  });
  assert.deepEqual(getFederalSnapMonthlyIncomeLimits(2, 'AK', '2026-10-01'), {
    grossMonthlyDollars: 2931,
    netMonthlyDollars: 2255,
  });
  assert.deepEqual(getFederalSnapMonthlyIncomeLimits(8, 'HI', '2026-10-01'), {
    grossMonthlyDollars: 6941,
    netMonthlyDollars: 5340,
  });
  assert.throws(
    () => getFederalSnapMonthlyIncomeLimits(1, 'GU', '2026-10-01'),
    ManualReviewRequiredError,
  );
  assert.throws(
    () => getFederalSnapMonthlyIncomeLimits(0, 'US', '2026-10-01'),
    RangeError,
  );
});

test('SSI benefits and resource limits resolve at their effective dates', () => {
  assert.equal(getFederalSsiBenefitRate(false, '2024-12-31'), 943);
  assert.equal(getFederalSsiBenefitRate(false, '2025-01-01'), 967);
  assert.equal(getFederalSsiBenefitRate(true, '2026-12-31'), 1491);
  assert.equal(getFederalSsiBenefitRate(true, '2027-01-01'), 1544);
  assert.equal(getFederalSsiResourceLimit(false, '2026-06-01'), 2000);
  assert.equal(getFederalSsiResourceLimit(true, '2026-06-01'), 3000);
  assert.equal(getFederalSsiIncomeExclusion('general', '2026-06-01'), 20);
  assert.equal(getFederalSsiIncomeExclusion('earned', '2026-06-01'), 65);
});

test('tax year 2026 amounts match the final IRS sources', () => {
  // Rev. Proc. 2025-32, sections 4.06(2), 4.10 and 4.14(3).
  assert.equal(getFederalEitcInvestmentIncomeLimit(2026), 12200);
  assert.deepEqual(getFederalAdditionalStandardDeduction(2026), {unmarried: 2050, married: 1650});
  assert.deepEqual(getFederalAmtParameters(2026, 'married_filing_jointly'), {
    exemptionAmount: 140200,
    rateThreshold: 244500,
  });
  assert.deepEqual(getFederalAmtParameters(2026, 'married_filing_separately'), {
    exemptionAmount: 70100,
    rateThreshold: 122250,
  });
  // Schedule 8812 (2026), lines 7 and 16b to 20.
  assert.equal(getFederalOtherDependentCredit(2026), 500);
  const refundable = getFederalRefundableCtcEarnedIncomeParameters(2026);
  assert.equal(refundable.earnedIncomeThreshold, 2500);
  assert.equal(refundable.rate, 0.15);
  assert.equal(refundable.reviewStatus, 'unverified');
  // Schedule 1-A (2026), Part V. Schedule SE (2026), line 7. Form 8863 (2026), line 8.
  assert.equal(getFederalSeniorDeduction(2026).perPerson, 6000);
  assert.equal(getFederalSelfEmploymentTax(2026).socialSecurityMaximum, 184500);
  assert.equal(getFederalAmericanOpportunityCreditParameters(2026).refundableCreditPercent, 40);
});

// Rev. Proc. 2024-40, section 2.15(3); Schedule 1-A, Schedule 8812 and Schedule SE for 2025.
test('the 2025 amounts for age, other dependents and self-employment are their own records', () => {
  assert.deepEqual(getFederalAdditionalStandardDeduction(2025), {unmarried: 2000, married: 1600});
  assert.equal(getFederalSeniorDeduction(2025).perPerson, 6000);
  assert.equal(getFederalSelfEmploymentTax(2025).socialSecurityMaximum, 176100);
  assert.equal(getFederalOtherDependentCredit(2025), 500);
});

test('the 2025 and 2026 amounts are not borrowed for a year with no record', () => {
  for (const read of [
    getFederalAdditionalStandardDeduction,
    getFederalSeniorDeduction,
    getFederalSelfEmploymentTax,
    getFederalOtherDependentCredit,
  ]) {
    assert.throws(() => read(2024), ManualReviewRequiredError);
    assert.throws(() => read(2027), ManualReviewRequiredError);
  }
});
