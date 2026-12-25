import {getRuleSourcePeriod} from './policySourcePeriod.mjs';

const Z3_FPL_POLICY_LITERAL =
  /\(assert\s+\(<=\s+\(\*\s*100\s+(monthlyGrossIncome|monthlyNetIncome|magiIncome|annualGrossIncome)\)\s+\(\*\s*(\d+)\s+(federalPovertyLevel|annualFPL)\)\)\)/g;
const Z3_RESOURCE_POLICY_LITERAL =
  /\(assert\s+\(<=\s+(resourceCents|countableResources)\s+(\d+)\)\)|\(assert\s+\(<=\s*(0)\s+(999999999)\)\)/g;
const Z3_EITC_PARAMETER_LIMIT =
  /z3Logic:\s*`\(assert\s+\(<=\s+adjustedGrossIncome\s+\$\{(FEDERAL_EITC_AGI_CEILING_CENTS|CA_CALEITC_AGI_CEILING_CENTS|CA_YCTC_AGI_CEILING_CENTS)\}\)\)`/g;
const Z3_EITC_NUMERIC_POLICY_LIMIT =
  /\(assert\s+\((?:<=|<|>=|>)\s*(adjustedGrossIncome|earnedIncome|investmentIncome|computedEitcCents)\s+(\d{4,})\s*\)\)/g;
const POLICY_VALUE_FIELD =
  /(?:income|fpl|poverty|resource|asset|benefit|allotment|credit|deduction|bracket|threshold|limit|rate|percent|pct|amount|maximum|minimum|standard|child|age|payment|cap|phase.?out|exemption|floor|ceiling|tax)/i;
const POLICY_OBJECT_VALUE =
  /["']?([A-Za-z_$][\w$.-]*)["']?\s*:\s*(-?\d[\d_]*(?:\.\d+)?)(?=\s*[,}])/g;
const POLICY_ASSIGNMENT_VALUE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(-?\d[\d_]*(?:\.\d+)?)/g;

const PROGRAM_CODES = [
  'CHI_EMERGENCY_AID',
  'MEDICAID',
  'MEDASSIST',
  'LIFELINE',
  'CCDF',
  'CCAP',
  'LIHEAP',
  'TANF',
  'TCA',
  'NSLP',
  'CHIP',
  'SEBT',
  'SNAP',
  'SSI',
  'WIC',
  'OHEP',
  'HEAP',
  'SBP',
  'EITC',
  'SNA',
  'CHI_UBR',
  'TAX_EITC',
];

function lastMatch(text, pattern) {
  return [...text.matchAll(pattern)].at(-1)?.[1];
}

function getRuleContext(lines, lineIndex) {
  const lowerBound = Math.max(0, lineIndex - 80);
  let startIndex = lowerBound;

  for (let index = lineIndex; index >= lowerBound; index--) {
    if (
      /^\s*\{\s*$/.test(lines[index]) ||
      /^\s*fr_[\w]+\s*:\s*\{\s*$/.test(lines[index])
    ) {
      startIndex = index;
      break;
    }
  }

  return lines.slice(startIndex, lineIndex + 1).join('\n');
}

function identifyProgramCode(value, ruleIdentifier, sourceFile) {
  const candidates = [value, ruleIdentifier, sourceFile]
    .filter(Boolean)
    .map(candidate => candidate.toUpperCase());
  const codes = [...PROGRAM_CODES].sort(
    (left, right) => right.length - left.length,
  );

  for (const candidate of candidates) {
    for (const code of codes) {
      if (
        candidate === code ||
        candidate.endsWith(`_${code}`) ||
        candidate.includes(`_${code}_`)
      ) {
        return code;
      }
    }
  }

  return undefined;
}

function inferParameterKey(programCode, incomeVariable, ruleIdentifier) {
  if (!programCode) return undefined;

  if (programCode === 'SNAP') {
    return incomeVariable === 'monthlyNetIncome'
      ? 'SNAP.net_income_limit_pct'
      : 'SNAP.gross_income_limit_pct';
  }

  if (programCode === 'MEDICAID') {
    const identity = (ruleIdentifier ?? '').toLowerCase();
    if (/pathways/.test(identity)) {
      return 'MEDICAID.pathways_income_limit_fpl_pct';
    }
    if (/child|pediatric/.test(identity)) {
      return 'MEDICAID.children_income_limit_fpl_pct';
    }
    if (/pregnan/.test(identity)) {
      return 'MEDICAID.pregnant_income_limit_fpl_pct';
    }
    if (/adult|expansion|parent|magi/.test(identity)) {
      return 'MEDICAID.income_limit_pct';
    }
    return undefined;
  }

  if (programCode === 'TANF') return 'TANF.tanf_gross_income_fpl_pct';
  if (programCode === 'LIHEAP') {
    return /fr_fed_liheap/.test(ruleIdentifier ?? '')
      ? 'LIHEAP.federal_fpl_ceiling_pct'
      : 'LIHEAP.income_limit_fpl_pct';
  }
  if (programCode === 'CCDF') {
    return 'CCDF.ccdf_monthly_income_limit_{householdSize}person';
  }
  if (programCode === 'CCAP') return 'CCAP.income_limit_fpl_pct';

  if (programCode === 'EITC' || programCode === 'TAX_EITC') {
    const identity = (ruleIdentifier ?? '').toLowerCase();
    if (/yctc/.test(identity)) {
      return 'california.income_tax.yctc_income_limit_exclusive_cents.{taxYear}';
    }
    if (/caleitc|california.*eitc/.test(identity)) {
      return 'california.income_tax.caleitc_income_limit_exclusive_cents.{taxYear}';
    }
    return 'federal.income_tax.eitc.{taxYear}[qualifyingChildCount].phaseOutEnd[filingStatus]';
  }

  if (programCode === 'NSLP' || programCode === 'SBP') {
    const mealCategory = /reduced/.test(ruleIdentifier ?? '')
      ? 'reduced'
      : 'free';
    return `${programCode}.${mealCategory}_income_limit_fpl_pct`;
  }

  if (['CHIP', 'WIC', 'MEDASSIST', 'LIFELINE', 'SNA', 'CHI_UBR', 'CHI_EMERGENCY_AID'].includes(programCode)) {
    return `${programCode}.income_limit_fpl_pct`;
  }
  if (programCode === 'SEBT') return 'sebt.income_limit_percent_fpl';

  return undefined;
}

function getSourceKind(sourceFile, sourceLine) {
  if (sourceFile === 'lib/policy-parameters/source/data/source-reconciliation.json') {
    return 'research-evidence';
  }
  if (
    sourceFile.startsWith('governance/workbook/') ||
    sourceFile ===
      'lib/policy-parameters/source/data/parameter-inventory.json' ||
    sourceFile ===
      'lib/policy-parameters/source/data/history/nyc-sna-legacy-values.json' ||
    sourceFile ===
      'artifacts/jawn-iee/source/engine/policy/parameters/history/benefit-policy-literal-source.json' ||
    sourceFile.startsWith(
      'artifacts/jawn-iee/source/programs/liheap/history/',
    ) ||
    sourceFile.startsWith('artifacts/jawn-iee/source/programs/vita/history/')
  ) {
    return 'historical-evidence';
  }

  if (sourceFile.startsWith('lib/policy-parameters/source/data/')) {
    return 'versioned-policy-data';
  }

  if (
    sourceFile.startsWith('.local/') ||
    sourceFile.startsWith('.agents/') ||
    sourceFile.startsWith('attached_assets/') ||
    /\.(?:md|txt|rst|adoc)$/i.test(sourceFile)
  ) {
    return 'research-evidence';
  }

  if (sourceFile.endsWith('/db/seeds/seedLifecycleFamilies.ts')) {
    return 'seeded-case-evidence';
  }

  if (sourceFile.startsWith('outputs/')) return 'generated-evidence';
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(sourceFile)) return 'test-fixture';
  if (/^\s*(?:\/\/|\/\*|\*|;)/.test(sourceLine)) return 'comment-example';
  if (
    sourceFile.includes('/engine/policy/governedRules/') ||
    sourceFile.includes('/engine/z3/jurisdictionRules/') ||
    sourceFile.includes('/authority/sources/axiomData/')
  ) {
    return 'jurisdiction-rule-source';
  }
  if (
    sourceFile.includes('/db/seeds/') ||
    sourceFile.includes('/authority/sources/seed')
  ) {
    return 'seed-source';
  }
  return 'candidate-source';
}

export function collectZ3FplPolicyLiteralCandidates(content, sourceFile) {
  const lines = content.split('\n');
  const candidates = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const sourceLine = lines[lineIndex];
    Z3_FPL_POLICY_LITERAL.lastIndex = 0;

    for (
      let match = Z3_FPL_POLICY_LITERAL.exec(sourceLine);
      match;
      match = Z3_FPL_POLICY_LITERAL.exec(sourceLine)
    ) {
      const context = getRuleContext(lines, lineIndex);
      const ruleIdentifier =
        lastMatch(context, /^\s*(?:id|ruleId)\s*:\s*['"`]([^'"`]+)['"`]/gm) ??
        lastMatch(context, /^\s*(fr_[\w]+)\s*:\s*\{/gm);
      const rawProgramCode = lastMatch(
        context,
        /^\s*programCode\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const identifiedProgramCode = identifyProgramCode(
        rawProgramCode,
        ruleIdentifier,
        sourceFile,
      );
      const programCode = rawProgramCode ?? identifiedProgramCode;
      const rawJurisdictionCode = lastMatch(
        context,
        /^\s*jurisdictionCode\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const jurisdictionFromPath = sourceFile.match(
        /\/(?:jurisdictionRules|axiomData)\/([a-z]{2,3})\.rules\.ts$/i,
      )?.[1];
      const jurisdictionCode = (
        rawJurisdictionCode ??
        jurisdictionFromPath ??
        (/fr_fed_/i.test(ruleIdentifier ?? '') ? 'us' : '')
      ).toLowerCase();

      const parameterKey = inferParameterKey(
        identifiedProgramCode,
        match[1],
        ruleIdentifier,
      );
      candidates.push({
        sourceFile,
        line: lineIndex + 1,
        ruleIdentifier,
        ...getRuleSourcePeriod(lines, lineIndex, sourceFile, context),
        jurisdictionCode: jurisdictionCode || undefined,
        sourceProgramCode: rawProgramCode,
        programCode: programCode?.toLowerCase(),
        incomeVariable: match[1],
        percentCandidate: Number(match[2]),
        povertyVariable: match[3],
        parameterKey,
        requiresManualReview: !parameterKey,
        sourceKind: getSourceKind(sourceFile, sourceLine),
      });
    }
  }

  return candidates;
}

export function collectZ3ResourcePolicyLiteralCandidates(content, sourceFile) {
  const lines = content.split('\n');
  const candidates = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    Z3_RESOURCE_POLICY_LITERAL.lastIndex = 0;
    for (
      let match = Z3_RESOURCE_POLICY_LITERAL.exec(lines[lineIndex]);
      match;
      match = Z3_RESOURCE_POLICY_LITERAL.exec(lines[lineIndex])
    ) {
      const context = getRuleContext(lines, lineIndex);
      const ruleIdentifier =
        lastMatch(context, /^\s*(?:id|ruleId)\s*:\s*['"`]([^'"`]+)['"`]/gm) ??
        lastMatch(context, /^\s*(fr_[\w]+)\s*:\s*\{/gm);
      const rawProgramCode = lastMatch(
        context,
        /^\s*programCode\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const identifiedProgramCode = identifyProgramCode(
        rawProgramCode,
        ruleIdentifier,
        sourceFile,
      );
      const programCode = rawProgramCode ?? identifiedProgramCode;

      const rawJurisdictionCode = lastMatch(
        context,
        /^\s*jurisdictionCode\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const jurisdictionFromPath = sourceFile.match(
        /\/(?:jurisdictionRules|axiomData)\/([a-z]{2,3})\.rules\.ts$/i,
      )?.[1];
      const jurisdictionCode = (
        rawJurisdictionCode ??
        jurisdictionFromPath ??
        (/fr_fed_|fr_us_/i.test(ruleIdentifier ?? '') ? 'US' : '')
      ).toLowerCase();
      const resourceVariable = match[1] ?? match[3];
      const amountCents = Number(match[2] ?? match[4]);
      const isUnboundedSentinel = amountCents === 999999999;
      const isSnapWaiverSentinel =
        identifiedProgramCode === 'SNAP' && isUnboundedSentinel;
      const parameterKey =
        identifiedProgramCode === 'SNAP' && !isUnboundedSentinel
          ? 'snap.resource_limits'
          : identifiedProgramCode === 'SSI'
            ? 'ssi.resource_limits'
            : undefined;
      const parameterSelection =
        identifiedProgramCode === 'SNAP'
          ? 'standard or elderlyOrDisabled selected from household facts'
          : identifiedProgramCode === 'SSI'
            ? 'individual or couple selected from the isCouple case fact'
            : undefined;
      const sourceKind = getSourceKind(sourceFile, lines[lineIndex]);
      const isEvidenceOnlySource = [
        'historical-evidence',
        'generated-evidence',
        'research-evidence',
        'test-fixture',
        'comment-example',
        'seeded-case-evidence',
      ].includes(sourceKind);

      candidates.push({
        sourceFile,
        line: lineIndex + 1,
        ruleIdentifier,
        jurisdictionCode: jurisdictionCode || undefined,
        parameterJurisdictionCode: parameterKey ? 'us' : undefined,
        sourceProgramCode: rawProgramCode,
        programCode: programCode?.toLowerCase(),
        resourceVariable,
        amountCents,
        parameterKey,
        parameterSelection,
        candidateType: isUnboundedSentinel
          ? 'unbounded-sentinel'
          : 'numeric-limit',
        recommendedResolution: isUnboundedSentinel
          ? isSnapWaiverSentinel
            ? 'replace the finite sentinel with explicit BBCE waiver logic'
            : 'replace the finite sentinel with explicit tautology or rule logic'
          : undefined,
        requiresManualReview:
          !parameterKey && !isUnboundedSentinel && !isEvidenceOnlySource,
        sourceKind,
      });
    }
  }

  return candidates;
}

export function collectNamedPolicyValueCandidates(content, sourceFile) {
  const lines = content.split('\n');
  const candidates = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const sourceLine = lines[lineIndex];
    const context = getRuleContext(lines, lineIndex);
    const ruleIdentifier =
      lastMatch(context, /^\s*(?:id|ruleId)\s*:\s*['"`]([^'"`]+)['"`]/gm) ??
      lastMatch(context, /^\s*(fr_[\w]+)\s*:\s*\{/gm);
    const rawProgramCode = lastMatch(
      context,
      /^\s*["']?programCode["']?\s*:\s*['"`]([^'"`]+)['"`]/gm,
    );
    const identifiedProgramCode = identifyProgramCode(
      rawProgramCode,
      ruleIdentifier,
      sourceFile,
    );
    const rawJurisdictionCode = lastMatch(
      context,
      /^\s*["']?jurisdictionCode["']?\s*:\s*['"`]([^'"`]+)['"`]/gm,
    );
    const parameterKey = lastMatch(
      context,
      /^\s*["']?(?:parameterKey|policyKey|key)["']?\s*:\s*['"`]([^'"`]+)['"`]/gm,
    );
    const jurisdictionFromPath = sourceFile.match(
      /\/(?:jurisdictionRules|axiomData)\/([a-z]{2,3})\.rules\.ts$/i,
    )?.[1];
    const jurisdictionCode = (
      rawJurisdictionCode ??
      jurisdictionFromPath ??
      (/fr_fed_|fr_us_/i.test(ruleIdentifier ?? '') ? 'US' : '')
    ).toLowerCase();

    const addCandidate = (fieldName, rawValue) => {
      if (!POLICY_VALUE_FIELD.test(fieldName)) return;
      if (/^(?:taxYear|programYear|fiscalYear|year)$/i.test(fieldName)) {
        return;
      }
      candidates.push({
        sourceFile,
        line: lineIndex + 1,
        ruleIdentifier,
        jurisdictionCode: jurisdictionCode || undefined,
        sourceProgramCode: rawProgramCode,
        programCode: (rawProgramCode ?? identifiedProgramCode)?.toLowerCase(),
        fieldName,
        policyValue: Number(rawValue.replaceAll('_', '')),
        parameterKey,
        requiresManualReview: !parameterKey,
        sourceKind: getSourceKind(sourceFile, sourceLine),
      });
    };

    POLICY_OBJECT_VALUE.lastIndex = 0;
    for (
      let match = POLICY_OBJECT_VALUE.exec(sourceLine);
      match;
      match = POLICY_OBJECT_VALUE.exec(sourceLine)
    ) {
      addCandidate(match[1], match[2]);
    }

    POLICY_ASSIGNMENT_VALUE.lastIndex = 0;
    for (
      let match = POLICY_ASSIGNMENT_VALUE.exec(sourceLine);
      match;
      match = POLICY_ASSIGNMENT_VALUE.exec(sourceLine)
    ) {
      addCandidate(match[1], match[2]);
    }
  }

  return candidates;
}

export function collectEitcParameterRuleCandidates(content, sourceFile) {
  const lines = content.split('\n');
  const candidates = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    Z3_EITC_PARAMETER_LIMIT.lastIndex = 0;
    for (
      let match = Z3_EITC_PARAMETER_LIMIT.exec(lines[lineIndex]);
      match;
      match = Z3_EITC_PARAMETER_LIMIT.exec(lines[lineIndex])
    ) {
      const context = getRuleContext(lines, lineIndex);
      const ruleIdentifier = lastMatch(
        context,
        /^\s*(?:id|ruleId)\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const rawProgramCode = lastMatch(
        context,
        /^\s*programCode\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const identifiedProgramCode = identifyProgramCode(
        rawProgramCode,
        ruleIdentifier,
        sourceFile,
      );
      const programCode = rawProgramCode ?? identifiedProgramCode;
      const parameterSymbol = match[1];
      const parameterKey =
        parameterSymbol === 'CA_YCTC_AGI_CEILING_CENTS'
          ? 'california.income_tax.yctc_income_limit_exclusive_cents.{taxYear}'
          : parameterSymbol === 'CA_CALEITC_AGI_CEILING_CENTS'
            ? 'california.income_tax.caleitc_income_limit_exclusive_cents.{taxYear}'
            : 'federal.income_tax.eitc.{taxYear}[qualifyingChildCount].phaseOutEnd[filingStatus]';

      candidates.push({
        sourceFile,
        line: lineIndex + 1,
        ruleIdentifier,
        sourceProgramCode: rawProgramCode,
        programCode: programCode?.toLowerCase(),
        parameterSymbol,
        parameterKey,
        requiredCaseFacts:
          parameterSymbol === 'FEDERAL_EITC_AGI_CEILING_CENTS'
            ? ['taxYear', 'filingStatus', 'qualifyingChildCount']
            : ['taxYear', 'qualifyingChildCount'],
        sourceKind: getSourceKind(sourceFile, lines[lineIndex]),
      });
    }

    Z3_EITC_NUMERIC_POLICY_LIMIT.lastIndex = 0;
    for (
      let match = Z3_EITC_NUMERIC_POLICY_LIMIT.exec(lines[lineIndex]);
      match;
      match = Z3_EITC_NUMERIC_POLICY_LIMIT.exec(lines[lineIndex])
    ) {
      const context = getRuleContext(lines, lineIndex);
      const ruleIdentifier = lastMatch(
        context,
        /^\s*(?:id|ruleId)\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const rawProgramCode = lastMatch(
        context,
        /^\s*programCode\s*:\s*['"`]([^'"`]+)['"`]/gm,
      );
      const identifiedProgramCode = identifyProgramCode(
        rawProgramCode,
        ruleIdentifier,
        sourceFile,
      );
      const programCode = rawProgramCode ?? identifiedProgramCode;
      if (
        identifiedProgramCode !== 'EITC' &&
        identifiedProgramCode !== 'TAX_EITC' &&
        !/eitc/i.test(ruleIdentifier ?? '')
      ) {
        continue;
      }

      const variableName = match[1];
      const parameterKey =
        variableName === 'investmentIncome'
          ? 'federal.income_tax.eitc_investment_income_limit.{taxYear}'
          : variableName === 'computedEitcCents'
            ? 'federal.income_tax.eitc.{taxYear}[qualifyingChildCount].maxCredit'
            : /yctc/i.test(ruleIdentifier ?? '')
              ? 'california.income_tax.yctc_income_limit_exclusive_cents.{taxYear}'
              : /state_ca|california/i.test(ruleIdentifier ?? '')
                ? 'california.income_tax.eitc.{taxYear}[qualifyingChildCount].phaseOutEndCents'
                : 'federal.income_tax.eitc.{taxYear}[qualifyingChildCount].phaseOutEnd[filingStatus]';

      candidates.push({
        sourceFile,
        line: lineIndex + 1,
        ruleIdentifier,
        sourceProgramCode: rawProgramCode,
        programCode: programCode?.toLowerCase(),
        parameterSymbol: variableName,
        policyValue: Number(match[2]),
        parameterKey,
        requiredCaseFacts: ['taxYear', 'filingStatus', 'qualifyingChildCount'],
        candidateType: 'numeric-literal',
        sourceKind: getSourceKind(sourceFile, lines[lineIndex]),
      });
    }
  }

  return candidates;
}
