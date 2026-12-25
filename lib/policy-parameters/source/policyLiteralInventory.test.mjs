import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectNamedPolicyValueCandidates,
  collectEitcParameterRuleCandidates,
  collectZ3FplPolicyLiteralCandidates,
  collectZ3ResourcePolicyLiteralCandidates,
} from './policyLiteralInventory.mjs';

test('records named policy values and exact source dimensions', () => {
  const source = [
    '{',
    '  "key": "md.snap.income_limit_fpl_pct",',
    '  "jurisdictionCode": "md",',
    '  "programCode": "MD_SNAP",',
    '  "grossIncomeLimitPercent": 200,',
    '}',
  ].join('\n');
  const [candidate] = collectNamedPolicyValueCandidates(
    source,
    'artifacts/jawn-iee/source/engine/policy/parameters/md-snap.json',
  );

  assert.equal(candidate?.sourceProgramCode, 'MD_SNAP');
  assert.equal(candidate?.programCode, 'md_snap');
  assert.equal(candidate?.jurisdictionCode, 'md');
  assert.equal(candidate?.fieldName, 'grossIncomeLimitPercent');
  assert.equal(candidate?.policyValue, 200);
  assert.equal(candidate?.parameterKey, 'md.snap.income_limit_fpl_pct');
  assert.equal(candidate?.requiresManualReview, false);
});

test('retains named policy values when no exact parameter key is present', () => {
  const source = [
    '{',
    '  "programCode": "NY_MEDICAID_MAGI",',
    '  "incomeLimitPercent": 138,',
    '}',
  ].join('\n');
  const [candidate] = collectNamedPolicyValueCandidates(
    source,
    'artifacts/jawn-iee/source/programs/medicaid/rules.json',
  );

  assert.equal(candidate?.programCode, 'ny_medicaid_magi');
  assert.equal(candidate?.fieldName, 'incomeLimitPercent');
  assert.equal(candidate?.policyValue, 138);
  assert.equal(candidate?.parameterKey, undefined);
  assert.equal(candidate?.requiresManualReview, true);
});

test('maps a jurisdiction SNAP rule to its exact parameter key', () => {
  const source = [
    '{',
    "  id: 'fr_md_snap_gross_income_200fpl_bbce',",
    "  jurisdictionCode: 'md',",
    "  programCode: 'md_snap',",
    "  z3Logic: '(assert (<= (* 100 monthlyGrossIncome) (* 200 federalPovertyLevel)))',",
    '}',
  ].join('\n');

  assert.deepEqual(
    collectZ3FplPolicyLiteralCandidates(
      source,
      'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/md.rules.ts',
    ),
    [
      {
        sourceFile:
          'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/md.rules.ts',
        line: 5,
        ruleIdentifier: 'fr_md_snap_gross_income_200fpl_bbce',
        jurisdictionCode: 'md',
        sourceProgramCode: 'md_snap',
        programCode: 'md_snap',
        incomeVariable: 'monthlyGrossIncome',
        percentCandidate: 200,
        povertyVariable: 'federalPovertyLevel',
        parameterKey: 'SNAP.gross_income_limit_pct',
        requiresManualReview: false,
        sourceKind: 'jurisdiction-rule-source',
      },
    ],
  );
});

test('reuses established FPL bindings and preserves source periods without inferring dates', () => {
  for (const [program, identity, expected] of [
    ['CHIP', 'children', 'CHIP.income_limit_fpl_pct'],
    ['WIC', 'income', 'WIC.income_limit_fpl_pct'],
    ['SEBT', 'income', 'sebt.income_limit_percent_fpl'],
    ['MEDICAID', 'adult', 'MEDICAID.income_limit_pct'],
    ['MEDICAID', 'pathways', 'MEDICAID.pathways_income_limit_fpl_pct'],
    ['MEDASSIST', 'magi', 'MEDASSIST.income_limit_fpl_pct'],
  ]) {
    const source = [
      '{',
      `  id: 'fr_md_${program.toLowerCase()}_${identity}',`,
      "  jurisdictionCode: 'md',",
      `  programCode: '${program}',`,
      "  z3Logic: '(assert (<= (* 100 annualGrossIncome) (* 185 annualFPL)))',",
      "  effectiveDate: '2026-02-01',",
      '}',
    ].join('\n');
    const [candidate] = collectZ3FplPolicyLiteralCandidates(
      source, 'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/md.rules.ts',
    );
    assert.equal(candidate.parameterKey, expected);
    assert.deepEqual(candidate.sourcePeriod, {effectiveFrom: '2026-02-01'});
    const [symbolic] = collectZ3FplPolicyLiteralCandidates(
      source.replace("'2026-02-01'", 'FY2026'),
      'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/md.rules.ts',
    );
    assert.deepEqual(symbolic.sourcePeriod, {effectiveFromExpression: 'FY2026'});
    const [declared] = collectZ3FplPolicyLiteralCandidates(
      "const FY2026 = new Date('2025-10-01');\n" +
        source.replace("'2026-02-01'", 'FY2026'),
      'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/md.rules.ts',
    );
    assert.deepEqual(declared.sourcePeriod, {
      effectiveFromExpression: 'FY2026',
      effectiveFrom: '2025-10-01',
    });
  }
});

test('preserves Medicaid category in the intended parameter key', () => {
  const source = [
    '{',
    "  id: 'fr_pa_medicaid_children_magi_319fpl',",
    "  jurisdictionCode: 'PA',",
    "  programCode: 'PA_MEDICAID',",
    "  z3Logic: '(assert (<= (* 100 magiIncome) (* 319 federalPovertyLevel)))',",
    '}',
  ].join('\n');

  assert.equal(
    collectZ3FplPolicyLiteralCandidates(
      source,
      'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/pa.rules.ts',
    )[0]?.parameterKey,
    'MEDICAID.children_income_limit_fpl_pct',
  );
});

test('keeps candidate expressions when the program key is unknown', () => {
  const source = "'(assert (<= (* 100 annualGrossIncome) (* 150 annualFPL)))',";
  const candidate = collectZ3FplPolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/z3/unknownRules.ts',
  )[0];

  assert.equal(candidate?.percentCandidate, 150);
  assert.equal(candidate?.parameterKey, undefined);
});

test('keeps CCAP separate from the broader CCDF program key', () => {
  const source = [
    '{',
    "  id: 'fr_md_ccap_income_300fpl',",
    "  jurisdictionCode: 'md',",
    "  programCode: 'MD_CCAP',",
    "  z3Logic: '(assert (<= (* 100 monthlyGrossIncome) (* 300 federalPovertyLevel)))',",
    '}',
  ].join('\n');
  const candidate = collectZ3FplPolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/api/db/authority/sources/axiomData/md-programs.rules.ts',
  )[0];

  assert.equal(candidate?.programCode, 'md_ccap');
  assert.equal(candidate?.parameterKey, 'CCAP.income_limit_fpl_pct');
});

test('maps CCDF FPL literals to the household-size parameter key', () => {
  const source = [
    '{',
    "  id: 'fr_mi_ccdf_150fpl',",
    "  jurisdictionCode: 'mi',",
    "  programCode: 'CCDF',",
    "  z3Logic: '(assert (<= (* 100 monthlyGrossIncome) (* 150 federalPovertyLevel)))',",
    '}',
  ].join('\n');
  const candidate = collectZ3FplPolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/policy/governedRules/liheap-ccdf-mi-ccdf.rules.ts',
  )[0];

  assert.equal(candidate?.programCode, 'ccdf');
  assert.equal(
    candidate?.parameterKey,
    'CCDF.ccdf_monthly_income_limit_{householdSize}person',
  );
});

test('preserves workbook candidates with their source evidence classification', () => {
  const source =
    "'(assert (<= (* 100 monthlyGrossIncome) (* 130 federalPovertyLevel)))',";
  const candidate = collectZ3FplPolicyLiteralCandidates(
    source,
    'governance/workbook/cells.jsonl',
  )[0];

  assert.equal(candidate?.sourceKind, 'historical-evidence');
  assert.equal(candidate?.percentCandidate, 130);
});

test('maps each jurisdiction SNAP resource rule to its federal parameter scope', () => {
  const source = [
    '{',
    "  id: 'fr_pa_snap_standard_resource_limit',",
    "  jurisdictionCode: 'pa',",
    "  programCode: 'pa_snap',",
    "  z3Logic: '(assert (<= resourceCents 275000))',",
    '}',
  ].join('\n');
  const candidate = collectZ3ResourcePolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/pa.rules.ts',
  )[0];

  assert.equal(candidate?.jurisdictionCode, 'pa');
  assert.equal(candidate?.programCode, 'pa_snap');
  assert.equal(candidate?.parameterKey, 'snap.resource_limits');
  assert.equal(candidate?.parameterJurisdictionCode, 'us');
  assert.equal(
    candidate?.parameterSelection,
    'standard or elderlyOrDisabled selected from household facts',
  );
});

test('uses the federal SSI resource parameter for individual or couple cases', () => {
  const source = [
    '{',
    "  id: 'fr_us_ssi_individual_resource_asset_eligible_limit',",
    "  jurisdictionCode: 'us',",
    "  programCode: 'SSI',",
    "  z3Logic: '(assert (<= resourceCents 200000))',",
    '}',
  ].join('\n');
  const candidate = collectZ3ResourcePolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/api/db/authority/sources/axiomData/federal-baseline.rules.ts',
  )[0];

  assert.equal(candidate?.jurisdictionCode, 'us');
  assert.equal(candidate?.parameterKey, 'ssi.resource_limits');
  assert.equal(candidate?.parameterJurisdictionCode, 'us');
  assert.equal(
    candidate?.parameterSelection,
    'individual or couple selected from the isCouple case fact',
  );
});

test('keeps the SSI couple rule as a separate source instance', () => {
  const source = [
    '{',
    "  id: 'fr_us_ssi_couple_resource_limit',",
    "  jurisdictionCode: 'us',",
    "  programCode: 'SSI',",
    "  z3Logic: '(assert (<= resourceCents 300000))',",
    '}',
  ].join('\n');
  const [candidate] = collectZ3ResourcePolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/api/db/authority/sources/axiomData/federal-baseline.rules.ts',
  );

  assert.equal(candidate?.jurisdictionCode, 'us');
  assert.equal(candidate?.parameterKey, 'ssi.resource_limits');
});

test('requires exact Medicaid category evidence before proposing an FPL key', () => {
  const source = [
    '{',
    "  id: 'fr_ny_medicaid_income_limit',",
    "  jurisdictionCode: 'ny',",
    "  programCode: 'NY_MEDICAID',",
    "  z3Logic: '(assert (<= (* 100 monthlyGrossIncome) (* 138 federalPovertyLevel)))',",
    '}',
  ].join('\n');
  const [candidate] = collectZ3FplPolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/ny.rules.ts',
  );

  assert.equal(candidate?.jurisdictionCode, 'ny');
  assert.equal(candidate?.programCode, 'ny_medicaid');
  assert.equal(candidate?.parameterKey, undefined);
  assert.equal(candidate?.requiresManualReview, true);
});

test('classifies the finite SNAP waiver sentinel as a rule-logic rewrite candidate', () => {
  const source = [
    '{',
    "  id: 'fr_ca_snap_resource_limit',",
    "  jurisdictionCode: 'ca',",
    "  programCode: 'SNAP',",
    "  z3Logic: '(assert (<= resourceCents 999999999))',",
    '}',
  ].join('\n');
  const candidate = collectZ3ResourcePolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/ca.rules.ts',
  )[0];

  assert.equal(candidate?.jurisdictionCode, 'ca');
  assert.equal(candidate?.candidateType, 'unbounded-sentinel');
  assert.equal(candidate?.parameterKey, undefined);
  assert.equal(candidate?.requiresManualReview, false);
  assert.equal(
    candidate?.recommendedResolution,
    'replace the finite sentinel with explicit BBCE waiver logic',
  );
});

test('classifies a constant-only finite sentinel as a rule-logic rewrite candidate', () => {
  const source = [
    '{',
    "  id: 'fr_chi_local_aid_unconditional',",
    "  jurisdictionCode: 'chi',",
    "  programCode: 'chi_emergency_aid',",
    "  z3Logic: '(assert (<= 0 999999999))',",
    '}',
  ].join('\n');
  const [candidate] = collectZ3ResourcePolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/chi.rules.ts',
  );

  assert.equal(candidate?.jurisdictionCode, 'chi');
  assert.equal(candidate?.programCode, 'chi_emergency_aid');
  assert.equal(candidate?.candidateType, 'unbounded-sentinel');
  assert.equal(candidate?.parameterKey, undefined);
  assert.equal(candidate?.requiresManualReview, false);
  assert.equal(
    candidate?.recommendedResolution,
    'replace the finite sentinel with explicit tautology or rule logic',
  );
});

test('retains generated resource candidates as evidence without rejecting them', () => {
  const source = [
    '{',
    "  id: 'fr_pa_snap_resource_limit',",
    "  jurisdictionCode: 'pa',",
    "  programCode: 'pa_snap',",
    "  z3Logic: '(assert (<= resourceCents 275000))',",
    '}',
  ].join('\n');
  const [candidate] = collectZ3ResourcePolicyLiteralCandidates(
    source,
    'outputs/archive/state-snap-rules.json',
  );

  assert.equal(candidate?.sourceKind, 'generated-evidence');
  assert.equal(candidate?.jurisdictionCode, 'pa');
  assert.equal(candidate?.programCode, 'pa_snap');
  assert.equal(candidate?.parameterKey, 'snap.resource_limits');
  assert.equal(candidate?.requiresManualReview, false);
});

test('retains resource candidates for programs beyond SNAP and SSI', () => {
  const source = [
    '{',
    "  id: 'fr_md_medicaid_resource_limit',",
    "  jurisdictionCode: 'md',",
    "  programCode: 'MEDICAID',",
    "  z3Logic: '(assert (<= resourceCents 100000))',",
    '}',
  ].join('\n');
  const [candidate] = collectZ3ResourcePolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/md.rules.ts',
  );

  assert.equal(candidate?.jurisdictionCode, 'md');
  assert.equal(candidate?.programCode, 'medicaid');
  assert.equal(candidate?.parameterKey, undefined);
  assert.equal(candidate?.requiresManualReview, true);
});

test('preserves a jurisdiction-specific program without inventing an alias key', () => {
  const source = [
    '{',
    "  id: 'fr_md_tca_income_limit',",
    "  jurisdictionCode: 'md',",
    "  programCode: 'MD_TCA',",
    "  z3Logic: '(assert (<= (* 100 monthlyGrossIncome) (* 100 federalPovertyLevel)))',",
    '}',
  ].join('\n');
  const [candidate] = collectZ3FplPolicyLiteralCandidates(
    source,
    'artifacts/jawn-iee/source/engine/z3/jurisdictionRules/md.rules.ts',
  );

  assert.equal(candidate?.sourceProgramCode, 'MD_TCA');
  assert.equal(candidate?.programCode, 'md_tca');
  assert.equal(candidate?.parameterKey, undefined);
});

test('maps generated EITC Z3 ceilings to tax-year policy keys and case facts', () => {
  const source = [
    '{',
    "  id: 'fr_state_ca_tax_yctc_agi_ceiling',",
    "  programCode: 'TAX_EITC',",
    "  z3Logic: '(assert (<= adjustedGrossIncome 3290100))',",
    '}',
  ].join('\n');
  const [candidate] = collectEitcParameterRuleCandidates(
    source,
    'artifacts/jawn-iee/source/api/db/authority/sources/seedZ3FormalRules.ts',
  );

  assert.equal(candidate?.programCode, 'tax_eitc');
  assert.equal(
    candidate?.parameterKey,
    'california.income_tax.yctc_income_limit_exclusive_cents.{taxYear}',
  );
  assert.deepEqual(candidate?.requiredCaseFacts, [
    'taxYear',
    'filingStatus',
    'qualifyingChildCount',
  ]);
  assert.equal(candidate?.candidateType, 'numeric-literal');
  assert.equal(candidate?.policyValue, 3_290_100);
});
