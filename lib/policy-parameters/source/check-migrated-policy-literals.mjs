/* global console, process */

import {readdir, readFile} from 'node:fs/promises';
import {dirname, extname, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFplScopeCoverage} from './policyScopeCoverage.mjs';
import {
  collectZ3FplPolicyLiteralCandidates,
  collectZ3ResourcePolicyLiteralCandidates,
  collectNamedPolicyValueCandidates,
  collectEitcParameterRuleCandidates,
} from './policyLiteralInventory.mjs';

const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
);
const roots = ['.'];
const extensions = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.json',
  '.jsonl',
  '.sql',
  '.py',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.csv',
  '.prisma',
  '.graphql',
  '.gql',
  '.sh',
  '.md',
  '.txt',
  '.rst',
  '.adoc',
]);
const excludedDirectories = new Set([
  '.git',
  'node_modules',
  '.cache',
  '.pythonlibs',
  '.upm',
  '.next',
  'coverage',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.turbo',
  '.security-results',
]);
const excludedDirectoryPaths = new Set(['.local/share']);
const retiredIdentifiers = [
  'FPL_THRESHOLDS_2024',
  'LIHEAP_FPL_THRESHOLD',
  'WIC_FPL_THRESHOLD',
  'SSI_FBR_INDIVIDUAL_CENTS',
  'SSI_RESOURCE_INDIVIDUAL_CENTS',
  'SSI_RESOURCE_COUPLE_CENTS',
  'CCDF_SMI_THRESHOLD',
  'EITC_MAX_INCOME_CENTS',
  'EITC_PHASEOUT_SIGNAL_CENTS',
  'SEBT_STANDARD_BENEFIT_CENTS',
  'JURISDICTION_EITC_RATES_FALLBACK',
  'STATE_TAX_PARAMS',
  'MARYLAND_COUNTY_TAX_RATES',
  'CALEITC_TY2025_BREAKPOINTS',
  'PENALTY_PER_FAILURE_TY2025',
  'JURISDICTION_EITC_PCT_TY2024',
  'SNAP_GROSS_LIMITS_MONTHLY_CENTS_48',
  'SNAP_GROSS_LIMITS_MONTHLY_CENTS_AK',
  'SNAP_GROSS_LIMITS_MONTHLY_CENTS_HI',
  'SNAP_GROSS_INCOME_FPL_PCT',
  'SNAP_NET_INCOME_FPL_PCT',
  'SNAP_BBCAT_GROSS_FPL_PCT',
  'SNAP_MINIMUM_BENEFIT_DOLLARS',
  'SNAP_MAX_ALLOTMENT_1PERSON_CENTS',
  'NYC_SNAP_BBCE_GROSS_FPL_PCT',
  'NYC_SNAP_BBCE_RESOURCE_TEST_WAIVED',
  'NYC_SNA_INCOME_FPL_PCT_APPROX',
  'NYC_SNA_MONTHLY_STANDARD',
  'SEBT_FALLBACK_BENEFIT_PER_CHILD_CENTS',
  'SEBT_FALLBACK_FPL_PCT',
  'SEBT_FALLBACK_MIN_AGE',
  'SEBT_FALLBACK_MAX_AGE',
  'SEBT_FALLBACK_SUMMER_START',
  'SEBT_FALLBACK_SUMMER_END',
  'CHIP_STATE_INCOME_LIMITS',
  'CHIP_FEDERAL_FLOOR_FPL',
  'TAX_YEAR_CONFIGS',
  'LIHEAP_FEDERAL_FPL_CEILING_PCT',
  'LIHEAP_FEDERAL_SMI_CEILING_PCT',
  'LIHEAP_SMI_ANNUAL_4PERSON',
  'SMI_HOUSEHOLD_ADJUSTMENT',
  'LIHEAP_INCOME_LIMIT_PCT',
  'LIHEAP_SMI_LIMIT_PCT',
  'VITA_INCOME_THRESHOLD_ANNUAL',
  'MD_LIHEAP_FPL_PCT',
  'LIHEAP_60PCT_SMI_FPL_EQUIVALENT',
  'CA_LIHEAP_FPL_PCT',
  'CO_LIHEAP_FPL_PCT',
  'DC_LIHEAP_FPL_PCT',
  'IL_LIHEAP_FPL_PCT',
  'NJ_LIHEAP_FPL_PCT',
  'OH_LIHEAP_FPL_PCT',
  'FPL_LIMITS_FEDERAL_DEFAULTS',
  'THRIFTY_FOOD_PLAN_2026',
  'THRIFTY_FOOD_PLAN_DEFAULTS',
  'AMT_EXEMPTION_SINGLE_TY2025',
  'AMT_EXEMPTION_MFJ_TY2025',
  'AMT_EXEMPTION_MFS_TY2025',
  'AMT_RATE_THRESHOLD_TY2025',
  'EITC_MIN_CREDIT_CENTS',
  'EITC_MAX_INVESTMENT_INCOME',
  'EITC_PHASEOUT_RATE_NO_CHILDREN',
  'EITC_PHASEOUT_RATE_ONE_CHILD',
  'EITC_PHASEOUT_RATE_TWO_CHILDREN',
  'EITC_PHASEOUT_RATE_THREE_PLUS_CHILDREN',
  'FEDERAL_EITC_AGI_CEILING_CENTS',
  'CA_CALEITC_AGI_CEILING_CENTS',
  'CA_YCTC_AGI_CEILING_CENTS',
  'maxBenefits2024',
];

// Extracted workbook evidence is inventoried, but is not executable product code.
// Retaining a historical quote is not reintroducing a calculation fallback.
const evidenceOnlyPrefixes = [
  'lib/policy-parameters/source/data/parameter-inventory.json',
  'governance/workbook/',
  'lib/policy-parameters/source/data/history/nyc-sna-legacy-values.json',
  'artifacts/jawn-iee/source/engine/policy/parameters/history/benefit-policy-literal-source.json',
  'artifacts/jawn-iee/source/programs/liheap/history/',
  'artifacts/jawn-iee/source/programs/vita/history/',
  'outputs/jawn-rule-source-inventory-2026-10-16/findings.json',
];

const retiredCalculationPatterns = [
  {
    pattern:
      /\bmaxExpensesCents\s*=\s*children\s*>=\s*2\s*\?\s*600000\s*:\s*300000\b/,
    name: 'fixed CDCC expense caps',
  },
  {
    pattern: /\bphaseOutStartCents\s*=\s*isMFJ\s*\?\s*16000000\s*:\s*8000000\b/,
    name: 'fixed AOTC phase-out starts',
  },
  {
    pattern: /\bphaseOutEndCents\s*=\s*isMFJ\s*\?\s*18000000\s*:\s*9000000\b/,
    name: 'fixed AOTC phase-out ends',
  },
  {
    pattern:
      /\b(?:SCHOOL_DAYS|FREE_LUNCH_CENTS|FREE_BKFST_CENTS|RED_LUNCH_CENTS|RED_BKFST_CENTS)\b/,
    name: 'school-meal reimbursement amounts',
  },
  {
    pattern: /\bfplAnnualCents\s*\*\s*(?:130|185)\b/,
    name: 'fixed school-meal income percentages',
  },
  {
    pattern: /\b(?:AMI_2025_DEFAULT|NATIONAL_FMR_CENTS|NATIONAL_FMR)\b/,
    name: 'Section 8 default schedules',
  },
  {
    pattern:
      /\b(?:jCode|mJCode)\s*===\s*['"]MD['"]\s*\?\s*200\s*:\s*(?:jCode|mJCode)\s*===\s*['"]PA['"]\s*\?\s*160\s*:\s*138\b/,
    name: 'cross-jurisdiction Medicaid FPL fallback',
  },
  {
    pattern: /\b(?:fm\.)?magiIncomeCents\s*>\s*50000\b/,
    name: 'fixed Medicaid MAGI anomaly threshold',
  },
  {
    pattern: /\b(?:fm\.)?incomeVariancePct\s*>\s*5\b/,
    name: 'fixed Medicaid income-variance threshold',
  },
  {
    pattern:
      /\bgetFplMonthlyCentsAtPercent\(\s*(?:fm\.)?householdSize\s*,\s*138\b/,
    name: 'fixed Medicaid FPL percentage lookup',
  },
  {
    pattern: /\bannualFPL\s*\*\s*1\.85\b/,
    name: 'inline WIC income-limit calculation',
    path: 'artifacts/jawn-iee/source/engine/hybrid/multiProgramAdapterConformance.service.ts',
  },
  {
    pattern:
      /\(assert\s+\(<=\s+\(\*\s*100\s+monthlyGrossIncome\)\s+\(\*\s*185\s+federalPovertyLevel\)\)\)/,
    name: 'literal WIC Z3 income threshold',
    path: 'artifacts/jawn-iee/source/engine/z3/wicRules.ts',
  },
  {
    pattern:
      /ruleId:\s*['"](?:WIC-INCOME-185FPL|(?:MD|PA)-TANF-INCOME-(?:200|185)FPL|PA-CHIP-INCOME-300FPL)['"]/,
    name: 'literal WIC, TANF, or CHIP Z3 income rule',
    path: 'artifacts/jawn-iee/source/engine/hybrid/neuroSymbolicEngine/policySnapshot.service.ts',
  },
  {
    pattern:
      /\b(?:smiProxy\s*=\s*annualFPL\s*\*\s*2(?:\.0)?|monthlyLimit\s*=\s*Math\.ceil\(\(smiProxy\s*\*\s*0\.85)/,
    name: 'CCDF FPL-based SMI proxy',
    path: 'artifacts/jawn-iee/source/engine/hybrid/multiProgramAdapterConformance.service.ts',
  },
  {
    pattern: /\bphaseOutThreshold\s*=\s*isMarried\s*\?\s*400000\s*:\s*200000\b/,
    name: 'inline CTC phase-out thresholds',
    path: 'artifacts/jawn-iee/source/engine/hybrid/multiProgramAdapterConformance.service.ts',
  },
  {
    pattern: /\bqualifyingChildren\s*\*\s*2000\b/,
    name: 'inline CTC per-child credit amount',
    path: 'artifacts/jawn-iee/source/engine/hybrid/multiProgramAdapterConformance.service.ts',
  },
  {
    pattern: /\bmonthlyBenefit\s*\+=\s*(?:47|52|35|26)\b/,
    name: 'inline WIC cash-equivalent benefit values',
    path: 'artifacts/jawn-iee/source/engine/hybrid/multiProgramAdapterConformance.service.ts',
  },
  {
    pattern: /\bfplPercent\s*<=\s*(?:138|200)\b/,
    name: 'cross-enrollment Medicaid and marketplace FPL shortcuts',
    path: 'artifacts/jawn-iee/source/cases/applications/benefitsCrossEnrollment.service.ts',
  },
  {
    pattern: /\bfplPercent\s*<=\s*(?:50|100)\b/,
    name: 'cross-enrollment TANF FPL shortcuts',
    path: 'artifacts/jawn-iee/source/cases/applications/benefitsCrossEnrollment.service.ts',
  },
  {
    pattern: /\b(?:adjustedGrossIncome|agi)\s*<\s*20000\b/i,
    name: 'SSI AGI eligibility proxy',
    path: 'artifacts/jawn-iee/source/cases/applications/benefitsCrossEnrollment.service.ts',
  },
  {
    pattern:
      /dependentAges\?\.some\(\s*\(\s*age\s*\)\s*=>\s*age\s*>=\s*65\s*\)/,
    name: 'unscoped cross-enrollment SSI age shortcut',
    path: 'artifacts/jawn-iee/source/cases/applications/benefitsCrossEnrollment.service.ts',
  },
  {
    pattern: /\b(?:netIncome|monthlyGrossIncome)\s*\*\s*0\.3\b/,
    name: 'SNAP benefit estimate from unverified income',
    path: 'artifacts/jawn-iee/source/cases/applications/benefitsCrossEnrollment.service.ts',
  },
  {
    pattern: /\btotalSampleIncome\s*\*\s*0\.2\b/,
    name: 'fixed SNAP earned-income deduction percentage',
  },
  {
    pattern: /\bnetIncome\s*\*\s*0\.3\b/,
    name: 'fixed SNAP allotment percentage',
  },
  {
    pattern:
      /\bhouseholdSize\s*<=\s*3\s*\?\s*198\s*:\s*householdSize\s*<=\s*6\s*\?\s*219\s*:\s*244\b/,
    name: 'fixed SNAP standard deduction schedule',
  },
  {
    pattern: /\b(?:limit130\s*:\s*1580|limit200\s*:\s*2430)\b/,
    name: 'fixed QC SNAP income-limit fallback',
  },
  {
    pattern:
      /\b(?:amtExemption(?:Amount)?|amtRateThreshold|amtTwentyEightPercentThreshold)\w*\s*=\s*(?:68_?500|88_?100|119_?550|137_?000|232_?600|239_?100)\b/i,
    name: 'fixed TY2025 AMT tax parameter',
  },
  {
    pattern: /VITA is free for incomes under \$73,000/i,
    name: 'fixed VITA referral income limit',
    path: 'artifacts/jawn-iee/source/cases/applications/benefitsCrossEnrollment.service.ts',
  },
  {
    pattern:
      /\bmonthlyUnearnedIncomeCents:\s*Math\.max\(0,\s*monthlyGross\s*-\s*monthlyEarned\)/,
    name: 'inconsistent income facts silently clamped to zero',
    path: 'artifacts/jawn-iee/source/engine/hybrid/neuroSymbolicEngine/normalizedIncomeContext.ts',
  },
  {
    pattern:
      /\bcountableResourcesCents:\s*householdFacts\.countableResourcesCents\s*\?\?\s*0\b/,
    name: 'missing countable-resource facts converted to zero',
    path: 'artifacts/jawn-iee/source/engine/hybrid/neuroSymbolicEngine/normalizedIncomeContext.ts',
  },
  {
    pattern: /\bstdEntry\?\.amount\s*\?\?\s*204\b/,
    name: 'fixed SNAP standard-deduction fallback',
    path: 'artifacts/jawn-iee/source/engine/z3/z3Solver.service.ts',
  },
  {
    pattern:
      /netIncome\s*\.mul\(\s*ctx\.Int\.val\(\s*[\d_]+(?:\.[\d_]+)?\s*\)\s*\)/,
    name: 'hardcoded SNAP net-income contribution in Z3 optimization',
    path: 'artifacts/jawn-iee/source/engine/z3/z3Solver.service.ts',
  },
  {
    pattern: /\?\?\s*stdDeductionTable\[stdDeductionTable\.length\s*-\s*1\]/,
    name: 'last-row SNAP standard-deduction fallback',
    path: 'artifacts/jawn-iee/source/engine/z3/z3Solver.service.ts',
  },
  {
    pattern: /\bhasElderlyOrDisabled\s*\?\s*4250\s*:\s*2750\b/,
    name: 'fixed SNAP QC resource limits',
    path: 'artifacts/jawn-iee/source/engine/policy/rules/snapQualityControlRules.service.ts',
  },
  {
    pattern: /\bhasElderlyOrDisabled\s*\?\?\s*false\b/,
    name: 'missing SNAP QC disability fact converted to false',
    path: 'artifacts/jawn-iee/source/engine/policy/rules/snapQualityControlRules.service.ts',
  },
  {
    pattern: /countable_resources\s*<=\s*(?:2000|3000)\b/,
    name: 'fixed SSI resource limit in ontology rules',
    path: 'artifacts/jawn-iee/source/engine/policy/ontologies/ontology/baseRules.ts',
  },
  {
    pattern: /\bCA_CALEITC_AGI_CEILING_CENTS\s*=\s*3_113_700\b/,
    name: 'fixed California CalEITC income limit',
    path: 'artifacts/jawn-vita-efile-diy/server/tax/authority/programs/state/jurisdiction-eitc-tables.ts',
  },
  {
    pattern: /\bFEDERAL_EITC_AGI_CEILING_CENTS\s*=\s*5_989_900\b/,
    name: 'fixed federal EITC income limit',
    path: 'artifacts/jawn-vita-efile-diy/server/tax/authority/programs/state/jurisdiction-eitc-tables.ts',
  },
  {
    pattern:
      /phaseOutStart\s*=\s*filingStatus\s*===\s*'married_joint'\s*\?\s*16000000\s*:\s*8000000/,
    name: 'fixed federal education-credit phase-out start',
    path: 'artifacts/jawn-vita-efile-diy/server/tax/authority/programs/maryland/income-tax/current/tax-rules-engine.ts',
  },
  {
    pattern:
      /phaseOutEnd\s*=\s*filingStatus\s*===\s*'married_joint'\s*\?\s*18000000\s*:\s*9000000/,
    name: 'fixed federal education-credit phase-out end',
    path: 'artifacts/jawn-vita-efile-diy/server/tax/authority/programs/maryland/income-tax/current/tax-rules-engine.ts',
  },
  {
    pattern: /\bCA_YCTC_AGI_CEILING_CENTS\s*=\s*CA_CALEITC_AGI_CEILING_CENTS\b/,
    name: 'unversioned California YCTC income limit',
    path: 'artifacts/jawn-vita-efile-diy/server/tax/authority/programs/state/jurisdiction-eitc-tables.ts',
  },
  {
    pattern:
      /export const (?:FEDERAL_EITC_AGI_CEILING|CA_CALEITC_AGI_CEILING|CA_YCTC_AGI_CEILING)_(?:DOLLARS|CENTS)\s*=\s*\d+/,
    name: 'hardcoded IEE EITC income limit',
    path: 'artifacts/jawn-iee/source/api/config/stateEitcTables.ts',
  },
  {
    pattern:
      /export const (?:FEDERAL_EITC_AGI_CEILING|CA_CALEITC_AGI_CEILING|CA_YCTC_AGI_CEILING)_CENTS\s*=\s*[\d_]+/,
    name: 'hardcoded shared EITC income limit',
    path: 'artifacts/jawn-iee/source/shared/config/jurisdictionEitcTables.ts',
  },
  {
    pattern: /WIC_INCOME_FPL_PCT\s*=\s*\d+/,
    name: 'hardcoded WIC income percentage',
    path: 'artifacts/jawn-iee/source/shared/wicPolicyConstants.ts',
  },
  {
    pattern:
      /fplPercent:\s*integer\('fpl_percent'\)\.notNull\(\)\.default\(\d+\)/,
    name: 'hardcoded WIC schema default',
    path: 'artifacts/jawn-iee/source/programs/snap/schema/programRules.schema.ts',
  },
  {
    pattern: /"fpl_percent"\s+integer\s+DEFAULT\s+\d+\s+NOT NULL/,
    name: 'hardcoded WIC baseline migration default',
    path: 'artifacts/jawn-iee/migrations/0000_jawn_iee_baseline.sql',
  },
  {
    pattern: /FPL_CY\d+_(?:BASE_DOLLARS|ADDITIONAL_PERSON)/,
    name: 'hardcoded WIC poverty guideline table',
    path: 'artifacts/jawn-iee/source/api/db/seeds/seedWicStateIncomeLimits.ts',
  },
];
const resourceEvidenceKinds = new Set([
  'historical-evidence',
  'generated-evidence',
  'research-evidence',
  'test-fixture',
  'comment-example',
  'seeded-case-evidence',
]);

async function* walk(directory) {
  const entries = await readdir(directory, {withFileTypes: true});
  for (const entry of entries) {
    const absolute = resolve(directory, entry.name);
    const repositoryPath = relative(repositoryRoot, absolute)
      .split(sep)
      .join('/');
    if (
      entry.isDirectory() &&
      (excludedDirectories.has(entry.name) ||
        excludedDirectoryPaths.has(repositoryPath))
    ) {
      continue;
    }
    if (entry.isDirectory()) {
      yield* walk(absolute);
    } else if (entry.isFile() && extensions.has(extname(entry.name))) {
      yield absolute;
    }
  }
}

const failures = [];
let checkedFiles = 0;
let evidenceFiles = 0;
let z3FplCandidateOccurrences = 0;
const z3FplCandidateFiles = new Set();
const z3FplCandidateInventory = [];
let z3ResourceCandidateOccurrences = 0;
const z3ResourceCandidateFiles = new Set();
const z3ResourceCandidateInventory = [];
let eitcParameterRuleOccurrences = 0;
const eitcParameterRuleFiles = new Set();
const eitcParameterRuleInventory = [];
let namedPolicyValueOccurrences = 0;
const namedPolicyValueFiles = new Set();
const namedPolicyValueInventory = [];
for (const root of roots) {
  const absoluteRoot = resolve(repositoryRoot, root);
  for await (const file of walk(absoluteRoot)) {
    if (file === fileURLToPath(import.meta.url)) continue;
    const repositoryPath = relative(repositoryRoot, file);
    const generatedOutputPath = repositoryPath
      .split('/')
      .some(part => ['build', 'dist', 'generated-artifacts'].includes(part));
    const evidenceOnly =
      generatedOutputPath ||
      repositoryPath.startsWith('outputs/') ||
      /\.(?:md|txt|rst|adoc)$/i.test(repositoryPath) ||
      repositoryPath.startsWith('.local/') ||
      repositoryPath.startsWith('.agents/') ||
      repositoryPath.startsWith('attached_assets/') ||
      evidenceOnlyPrefixes.some(prefix => repositoryPath.startsWith(prefix));
    if (evidenceOnly) evidenceFiles++;
    else checkedFiles++;

    const content = await readFile(file, 'utf8');
    const candidateInventory = collectZ3FplPolicyLiteralCandidates(
      content,
      repositoryPath,
    );
    if (candidateInventory.length > 0) {
      z3FplCandidateInventory.push(...candidateInventory);
      z3FplCandidateOccurrences += candidateInventory.length;
      z3FplCandidateFiles.add(repositoryPath);
    }
    const resourceCandidateInventory = collectZ3ResourcePolicyLiteralCandidates(
      content,
      repositoryPath,
    );
    if (resourceCandidateInventory.length > 0) {
      z3ResourceCandidateInventory.push(...resourceCandidateInventory);
      z3ResourceCandidateOccurrences += resourceCandidateInventory.length;
      z3ResourceCandidateFiles.add(repositoryPath);
    }
    const namedPolicyValueCandidates = collectNamedPolicyValueCandidates(
      content,
      repositoryPath,
    );
    if (namedPolicyValueCandidates.length > 0) {
      namedPolicyValueInventory.push(...namedPolicyValueCandidates);
      namedPolicyValueOccurrences += namedPolicyValueCandidates.length;
      namedPolicyValueFiles.add(repositoryPath);
    }
    const eitcParameterRuleCandidates = collectEitcParameterRuleCandidates(
      content,
      repositoryPath,
    );
    if (eitcParameterRuleCandidates.length > 0) {
      eitcParameterRuleInventory.push(...eitcParameterRuleCandidates);
      eitcParameterRuleOccurrences += eitcParameterRuleCandidates.length;
      eitcParameterRuleFiles.add(repositoryPath);
    }
    if (evidenceOnly) continue;
    if (
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(repositoryPath) &&
      repositoryPath !==
        'lib/policy-parameters/source/policyLiteralInventory.mjs'
    ) {
      for (const identifier of retiredIdentifiers) {
        if (content.includes(identifier)) {
          failures.push(
            `${relative(repositoryRoot, file)} contains ${identifier}`,
          );
        }
      }
    }
    for (const candidate of eitcParameterRuleCandidates) {
      if (
        candidate.candidateType === 'numeric-literal' &&
        ![
          'historical-evidence',
          'generated-evidence',
          'test-fixture',
          'comment-example',
        ].includes(candidate.sourceKind)
      ) {
        failures.push(
          `${repositoryPath}:${candidate.line} hardcodes EITC value ${candidate.policyValue}; use ${candidate.parameterKey}`,
        );
      }
    }
    for (const candidate of resourceCandidateInventory) {
      if (resourceEvidenceKinds.has(candidate.sourceKind)) continue;
      const resolution = candidate.parameterKey
        ? `resolve ${candidate.parameterKey} at ${candidate.parameterJurisdictionCode}`
        : (candidate.recommendedResolution ??
          'identify the exact approved parameter or rule representation');
      failures.push(
        `${candidate.sourceFile}:${candidate.line} retains an active numeric resource rule value ${candidate.amountCents}; ${resolution}`,
      );
    }
    if (
      repositoryPath.startsWith('lib/policy-parameters/source/data/') &&
      repositoryPath.endsWith('.json')
    ) {
      const policyDocument = JSON.parse(content);
      const aliases = policyDocument.jurisdictionAliases;
      if (
        aliases &&
        typeof aliases === 'object' &&
        Object.keys(aliases).length > 0
      ) {
        failures.push(
          `${repositoryPath} contains jurisdiction aliases in policy data`,
        );
      }
    }
    if (
      /\b(?:programDefaultsDollars|TAX_CREDIT_MAX_ANNUAL_CENTS|PHL_ANNUAL_BENEFIT_CENTS)\b/.test(
        content,
      )
    ) {
      failures.push(
        `${relative(repositoryRoot, file)} contains a retired screener amount-fallback table`,
      );
    }
    for (const {pattern, name, path} of retiredCalculationPatterns) {
      if (path && path !== repositoryPath) continue;
      if (pattern.test(content)) {
        failures.push(
          `${repositoryPath} contains retired ${name}; resolve the value from its governing effective policy source`,
        );
      }
    }
    if (
      /\bbenefitMonthlyCents\s*=\s*4300\b|\bincomeLimit\s*=\s*6700000\b/.test(
        content,
      )
    ) {
      failures.push(
        `${repositoryPath} contains a retired LIHEAP or VITA amount fallback`,
      );
    }
    const interchangeFallbackPatterns = [
      {
        pattern: /return\s+['"]MD['"]\s*;/,
        name: 'silent Maryland jurisdiction substitution',
      },
      {
        pattern: /return\s+['"]snap['"]\s*;/,
        name: 'silent SNAP program substitution',
      },
      {
        pattern: /return\s+['"]liheap['"]\s+as\s+ProgramCode/,
        name: 'OHEP-to-LIHEAP program alias',
      },
      {
        pattern: /if\s*\(!val\s*\|\|\s*val\s*===\s*['"]['"]\)\s*return\s+0/,
        name: 'missing interchange facts converted to zero',
      },
    ];
    if (
      [
        'artifacts/jawn-iee/source/shared/types/eedictionary.ts',
        'artifacts/jawn-iee/source/shared/schemas/eeDataDictionary.ts',
      ].includes(repositoryPath)
    ) {
      for (const {pattern, name} of interchangeFallbackPatterns) {
        if (pattern.test(content)) {
          failures.push(`${repositoryPath} contains ${name}`);
        }
      }
    }
  }
}

const emitInventoryJson = process.argv.includes('--inventory-json');
if (emitInventoryJson) {
  console.log(
    JSON.stringify(
      {
        scannedSourceFiles: checkedFiles,
        evidenceFiles,
        ownerApprovedTier: 0,
        coverageBoundary: 'Candidate counts and key mappings are not source verification or national completeness. Null scopes and unresolved date expressions remain visible; source dates are never inferred from a fiscal-year label.',
        fplScopeCoverage: buildFplScopeCoverage(z3FplCandidateInventory),
        candidateCount: z3FplCandidateOccurrences,
        candidateFiles: z3FplCandidateFiles.size,
        candidates: z3FplCandidateInventory,
        resourceCandidateCount: z3ResourceCandidateOccurrences,
        resourceCandidateFiles: z3ResourceCandidateFiles.size,
        resourceCandidates: z3ResourceCandidateInventory,
        namedPolicyValueCount: namedPolicyValueOccurrences,
        namedPolicyValueFiles: namedPolicyValueFiles.size,
        namedPolicyValues: namedPolicyValueInventory,
        eitcParameterRuleCount: eitcParameterRuleOccurrences,
        eitcParameterRuleFiles: eitcParameterRuleFiles.size,
        eitcParameterRules: eitcParameterRuleInventory,
      },
      null,
      2,
    ),
  );
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else if (!emitInventoryJson) {
  console.log(
    `Checked ${checkedFiles} recursive application source/data files and inventoried ${evidenceFiles} research, generated, and attachment evidence files; package caches, dependency trees, and Git objects are excluded. No migrated fallback identifiers or active numeric resource rules were reintroduced. The full inventory includes ${namedPolicyValueOccurrences} named policy-value candidates in ${namedPolicyValueFiles.size} files, ${z3FplCandidateOccurrences} Z3 FPL expressions in ${z3FplCandidateFiles.size} files, ${z3ResourceCandidateOccurrences} Z3 resource expressions in ${z3ResourceCandidateFiles.size} files, and ${eitcParameterRuleOccurrences} EITC expressions in ${eitcParameterRuleFiles.size} files. Use --inventory-json for exact source-line records; every source row retains its exact program and jurisdiction when available, and historical and generated evidence remains inventoried and preserved.`,
  );
}
