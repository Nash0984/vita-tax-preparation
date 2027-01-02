/**
 * HTTP client for the shared Nash0984/rules-jawn neurosymbolic rules engine.
 *
 * Uses one calculation route (/v1/rules/{id}/evaluate) with Z3 checking
 * toggleable via `verify: boolean`, and supports /v1/verify-explanation for
 * SHA-256 quote-attested explanation gating. When rules-jawn is not configured,
 * callers can run local deterministic credit checks through
 * `neuroSymbolicHybridGateway`, reporting `z3Checked: false` explicitly.
 */

import {
  neuroSymbolicHybridGateway,
  type TaxCreditFactsInput,
} from '../../tax/neuroSymbolicHybridGateway';

export type RulesJawnZ3Status =
  | 'verified'
  | 'not_configured'
  | 'disagreement'
  | 'unsupported'
  | 'unavailable'
  | 'not_requested';

export interface RulesJawnConfig {
  baseUrl: string;
  token: string | null;
}

export interface RulesJawnSearchHit {
  id: string;
  program: string;
  jurisdiction: string;
  title: string;
  summary: string;
  effectiveFrom: string | null;
  releaseVersion: string | null;
  sourceUrl: string | null;
  citations: string[];
  attestedQuotes: Array<{ quote: string; quoteSha256: string | null }>;
}

export interface SymbolicVerificationSummary {
  engine: 'rules-jawn' | 'local-neurosymbolic-gateway';
  ruleId: string;
  releaseVersion: string | null;
  status: string;
  value: unknown;
  z3Requested: boolean;
  z3Checked: boolean;
  z3Status: RulesJawnZ3Status;
  jsAgreement: boolean | null;
  proofChecked: boolean;
  rulesApplied: string[];
  unsatCore: string[];
  counterfactuals: unknown[];
  attestedQuotes: string[];
}

export interface ExplanationGateResult {
  allowed: boolean;
  reasonCode?: string;
  checked: string[];
  notChecked: string[];
  proofDigest?: string | null;
  attestedQuoteCount?: number;
}

const REQUEST_TIMEOUT_MS = 5_000;

function isLocalhostHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1'
  );
}

export function resolveRulesJawnConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): RulesJawnConfig | null {
  const rawUrl =
    env.RULES_JAWN_API_URL?.trim() ||
    env.JAWN_API_RULES_CONTRACT_URL?.trim() ||
    '';
  if (!rawUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('RULES_JAWN_API_URL is not a valid URL.');
  }

  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.protocol !== 'https:' &&
      !(parsed.protocol === 'http:' && isLocalhostHost(parsed.hostname)))
  ) {
    throw new Error(
      'RULES_JAWN_API_URL must use HTTPS outside localhost and omit credentials, query, or hash.',
    );
  }

  const token =
    env.RULES_JAWN_API_TOKEN?.trim() ||
    env.JAWN_API_RULES_CONTRACT_TOKEN?.trim() ||
    null;
  return {
    baseUrl: parsed.href.replace(/\/+$/, ''),
    token,
  };
}

function buildHeaders(config: RulesJawnConfig, hasBody: boolean): Record<string, string> {
  return {
    Accept: 'application/json',
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
    'X-Jawn-Product': 'jawn_vita_efile_diy',
  };
}

async function fetchJson(
  config: RulesJawnConfig,
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown>; releaseVersion: string | null }> {
  const response = await fetch(`${config.baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: buildHeaders(config, options.body !== undefined),
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  if (response.status >= 300 && response.status < 400) {
    void response.body?.cancel();
    throw new Error('rules-jawn returned an unexpected redirect.');
  }

  const releaseVersion = response.headers.get('rules-release-version');
  const parsed = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  return { status: response.status, body: parsed, releaseVersion };
}

function extractLegalBasis(rulePayload: Record<string, unknown>): {
  citations: string[];
  attestedQuotes: Array<{ quote: string; quoteSha256: string | null }>;
  effectiveFrom: string | null;
} {
  const ruleObj =
    rulePayload.rule && typeof rulePayload.rule === 'object'
      ? (rulePayload.rule as Record<string, unknown>)
      : rulePayload;
  const versions = Array.isArray(ruleObj.versions)
    ? (ruleObj.versions as Array<Record<string, unknown>>)
    : [];
  const inForceIdx =
    typeof rulePayload.inForceVersion === 'number'
      ? rulePayload.inForceVersion
      : versions.length - 1;
  const version = versions[inForceIdx] ?? versions[0];
  if (!version) {
    return { citations: [], attestedQuotes: [], effectiveFrom: null };
  }

  const legalBasis = Array.isArray(version.legal_basis)
    ? (version.legal_basis as Array<Record<string, unknown>>)
    : [];
  const citations: string[] = [];
  const attestedQuotes: Array<{ quote: string; quoteSha256: string | null }> = [];
  for (const entry of legalBasis) {
    if (typeof entry.citation === 'string' && entry.citation.trim()) {
      citations.push(entry.citation.trim());
    }
    if (typeof entry.quote === 'string' && entry.quote.trim()) {
      attestedQuotes.push({
        quote: entry.quote.trim(),
        quoteSha256:
          typeof entry.quote_sha256 === 'string' ? entry.quote_sha256 : null,
      });
    }
  }
  const effectiveFrom =
    typeof version.effective_from === 'string'
      ? version.effective_from.slice(0, 10)
      : null;

  return { citations, attestedQuotes, effectiveFrom };
}

export async function searchRulesJawn(
  params: {
    q: string;
    jurisdiction?: string;
    program?: string;
    limit?: number;
    asOf?: string;
  },
  configOverride?: RulesJawnConfig | null,
): Promise<RulesJawnSearchHit[]> {
  const config =
    configOverride === undefined ? resolveRulesJawnConfig() : configOverride;
  if (!config) return [];

  const query = new URLSearchParams();
  if (params.q.trim()) query.set('q', params.q.trim());
  if (params.jurisdiction) query.set('jurisdiction', params.jurisdiction);
  if (params.program) query.set('program', params.program);
  query.set('limit', String(Math.min(Math.max(params.limit ?? 5, 1), 10)));

  const listRes = await fetchJson(config, `/v1/rules?${query.toString()}`);
  if (listRes.status < 200 || listRes.status >= 300) return [];

  const rawRules = Array.isArray(listRes.body.rules)
    ? (listRes.body.rules as Array<Record<string, unknown>>)
    : [];

  const asOf = params.asOf ?? new Date().toISOString().slice(0, 10);
  const hits: RulesJawnSearchHit[] = [];

  for (let i = 0; i < rawRules.length; i += 1) {
    const raw = rawRules[i]!;
    const id =
      typeof raw.id === 'string'
        ? raw.id.trim()
        : typeof raw.rule_id === 'string'
          ? raw.rule_id.trim()
          : '';
    if (!id) continue;

    let citations: string[] = [];
    let attestedQuotes: Array<{ quote: string; quoteSha256: string | null }> = [];
    let effectiveFrom =
      typeof raw.firstEffective === 'string'
        ? raw.firstEffective.slice(0, 10)
        : typeof raw.effective_from === 'string'
          ? raw.effective_from.slice(0, 10)
          : null;
    let releaseVersion = listRes.releaseVersion;

    if (i < 3) {
      try {
        const detail = await fetchJson(
          config,
          `/v1/rules/${encodeURIComponent(id)}?on=${encodeURIComponent(asOf)}`,
        );
        if (detail.status >= 200 && detail.status < 300) {
          const basis = extractLegalBasis(detail.body);
          citations = basis.citations;
          attestedQuotes = basis.attestedQuotes;
          effectiveFrom = basis.effectiveFrom ?? effectiveFrom;
          releaseVersion = detail.releaseVersion ?? releaseVersion;
        }
      } catch {
        // Keep summary hit when rule detail lookup times out.
      }
    }

    const summary =
      typeof raw.summary === 'string' && raw.summary.trim()
        ? raw.summary.trim()
        : typeof raw.title === 'string'
          ? raw.title.trim()
          : id;

    hits.push({
      id,
      program:
        typeof raw.program === 'string' && raw.program.trim()
          ? raw.program.trim()
          : 'tax',
      jurisdiction:
        typeof raw.jurisdiction === 'string' && raw.jurisdiction.trim()
          ? raw.jurisdiction.trim()
          : 'US',
      title:
        typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim()
          : id,
      summary,
      effectiveFrom,
      releaseVersion,
      sourceUrl: `${config.baseUrl}/v1/rules/${encodeURIComponent(id)}`,
      citations,
      attestedQuotes,
    });
  }

  return hits;
}

function mapZ3Status(
  verifyRequested: boolean,
  body: Record<string, unknown>,
): {
  z3Checked: boolean;
  z3Status: RulesJawnZ3Status;
  jsAgreement: boolean | null;
  proofChecked: boolean;
} {
  if (!verifyRequested) {
    return {
      z3Checked: false,
      z3Status: 'not_requested',
      jsAgreement: null,
      proofChecked: false,
    };
  }
  const solver =
    (body.verification && typeof body.verification === 'object'
      ? (body.verification as Record<string, unknown>)
      : body.solver && typeof body.solver === 'object'
        ? (body.solver as Record<string, unknown>)
        : null) ?? {};
  const solverDetails =
    solver.solver && typeof solver.solver === 'object'
      ? (solver.solver as Record<string, unknown>)
      : solver;
  const reasonCode =
    typeof solver.reasonCode === 'string'
      ? solver.reasonCode
      : typeof body.reasonCode === 'string'
        ? body.reasonCode
        : '';
  const jsAgreement =
    typeof solver.jsAgreement === 'boolean'
      ? solver.jsAgreement
      : typeof body.jsAgreement === 'boolean'
        ? body.jsAgreement
        : null;
  const proofChecked = solverDetails.proofChecked === true;
  const uniqueness =
    typeof solverDetails.uniqueness === 'string'
      ? solverDetails.uniqueness
      : typeof solver.uniqueness === 'string'
        ? solver.uniqueness
        : null;

  if (reasonCode === 'Z3_NOT_CONFIGURED') {
    return { z3Checked: false, z3Status: 'not_configured', jsAgreement, proofChecked };
  }
  if (reasonCode === 'ENGINES_DISAGREE' || jsAgreement === false) {
    return { z3Checked: true, z3Status: 'disagreement', jsAgreement: false, proofChecked };
  }
  if (/UNSUPPORTED/i.test(reasonCode)) {
    return { z3Checked: false, z3Status: 'unsupported', jsAgreement, proofChecked };
  }
  if (uniqueness === 'unsat') {
    return { z3Checked: true, z3Status: 'verified', jsAgreement, proofChecked };
  }
  return { z3Checked: false, z3Status: 'unavailable', jsAgreement, proofChecked };
}

export async function evaluateRuleJawn(
  params: {
    id: string;
    facts: Record<string, unknown>;
    on?: string;
    verify?: boolean;
  },
  configOverride?: RulesJawnConfig | null,
): Promise<SymbolicVerificationSummary> {
  const config =
    configOverride === undefined ? resolveRulesJawnConfig() : configOverride;
  if (!config) {
    throw new Error('rules-jawn is not configured.');
  }
  const verify = Boolean(params.verify);
  const res = await fetchJson(
    config,
    `/v1/rules/${encodeURIComponent(params.id)}/evaluate`,
    {
      method: 'POST',
      body: {
        facts: params.facts,
        ...(params.on ? { on: params.on } : {}),
        trace: true,
        verify,
        explainDenial: true,
        findCounterfactuals: true,
      },
    },
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`rules-jawn evaluate failed with HTTP ${res.status}.`);
  }

  const z3 = mapZ3Status(verify, res.body);
  const trace = Array.isArray(res.body.trace)
    ? (res.body.trace as Array<Record<string, unknown>>)
    : [];
  const rulesApplied = trace
    .map((entry) => (typeof entry.rule === 'string' ? entry.rule : ''))
    .filter(Boolean);
  const verification =
    res.body.verification && typeof res.body.verification === 'object'
      ? (res.body.verification as Record<string, unknown>)
      : {};
  const unsatCore = Array.isArray(verification.unsatCore)
    ? (verification.unsatCore as string[])
    : Array.isArray(res.body.unsatCore)
      ? (res.body.unsatCore as string[])
      : [];
  const counterfactuals = Array.isArray(verification.counterfactuals)
    ? (verification.counterfactuals as unknown[])
    : Array.isArray(res.body.counterfactuals)
      ? (res.body.counterfactuals as unknown[])
      : [];
  const quoteHashes =
    res.body.rule && typeof res.body.rule === 'object'
      ? (res.body.rule as Record<string, unknown>).quoteHashes
      : undefined;
  const attestedQuotes = Array.isArray(quoteHashes)
    ? (quoteHashes as Array<Record<string, unknown>>)
        .map((q) => (typeof q.quote === 'string' ? q.quote : ''))
        .filter(Boolean)
    : [];

  return {
    engine: 'rules-jawn',
    ruleId: params.id,
    releaseVersion: res.releaseVersion,
    status:
      typeof res.body.status === 'string' ? res.body.status : 'resolved',
    value: res.body.value ?? null,
    z3Requested: verify,
    z3Checked: z3.z3Checked,
    z3Status: z3.z3Status,
    jsAgreement: z3.jsAgreement,
    proofChecked: z3.proofChecked,
    rulesApplied: rulesApplied.length > 0 ? rulesApplied : [params.id],
    unsatCore,
    counterfactuals,
    attestedQuotes,
  };
}

export async function verifyExplanationWithRulesJawn(
  params: {
    explanation: string;
    ruleId: string;
    facts: Record<string, unknown>;
    on?: string;
    quotedExcerpts: string[];
  },
  configOverride?: RulesJawnConfig | null,
): Promise<ExplanationGateResult> {
  const config =
    configOverride === undefined ? resolveRulesJawnConfig() : configOverride;
  if (!config) {
    throw new Error('rules-jawn is not configured.');
  }
  const res = await fetchJson(config, '/v1/verify-explanation', {
    method: 'POST',
    body: {
      explanation: params.explanation,
      rule: {
        id: params.ruleId,
        facts: params.facts,
        ...(params.on ? { on: params.on } : {}),
      },
      quotedExcerpts: params.quotedExcerpts,
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(
      `rules-jawn verify-explanation failed with HTTP ${res.status}.`,
    );
  }
  return {
    allowed: res.body.allowed === true,
    ...(typeof res.body.reasonCode === 'string'
      ? { reasonCode: res.body.reasonCode }
      : {}),
    checked: Array.isArray(res.body.checked)
      ? (res.body.checked as string[])
      : [],
    notChecked: Array.isArray(res.body.notChecked)
      ? (res.body.notChecked as string[])
      : [],
    proofDigest:
      typeof res.body.proofDigest === 'string' ? res.body.proofDigest : null,
    attestedQuoteCount:
      typeof res.body.attestedQuoteCount === 'number'
        ? res.body.attestedQuoteCount
        : undefined,
  };
}

export async function verifyWithLocalCreditGateway(
  creditType: 'eitc' | 'ctc' | 'aoc',
  facts: TaxCreditFactsInput,
  proposedAmount?: number,
): Promise<SymbolicVerificationSummary> {
  const result = await neuroSymbolicHybridGateway.verifyTaxCreditEligibility(
    'knowledge-assistant-check',
    creditType,
    facts,
    { proposedAmount, triggeredBy: 'vita-knowledge-assistant' },
  );
  return {
    engine: 'local-neurosymbolic-gateway',
    ruleId: `federal.income_tax.${creditType}`,
    releaseVersion: null,
    status: result.symbolicLayer.result,
    value: result.creditEligibility,
    z3Requested: false,
    z3Checked: false,
    z3Status: 'not_configured',
    jsAgreement: true,
    proofChecked: false,
    rulesApplied: result.symbolicLayer.rulesApplied,
    unsatCore: [],
    counterfactuals: [],
    attestedQuotes: [],
  };
}

export const RULES_JAWN_IMMIGRATION_TAX_RULE_IDS = {
  eitcFilerResidencyAndSsn: 'eitc.immigration-status.filer-residency-and-ssn',
  eitcQualifyingChildSsn: 'eitc.immigration-status.qualifying-child-ssn',
  eitcCreditAmountWithSsn: 'federal.eitc.credit-amount-with-ssn-eligibility',
  ctcFilerAndChildSsnEligible: 'federal.ctc.filer-and-child-ssn-eligible',
  ctcOtherDependentFallbackCount: 'federal.ctc.other-dependent-credit-fallback-count',
  ctcCreditBeforeTaxLimitWithSsn: 'federal.ctc.credit-before-tax-limit-with-ssn',
  ctcAdditionalCreditWithSsn: 'federal.ctc.additional-child-tax-credit-with-ssn',
  itinIsExpired: 'federal.itin.is-expired',
  residencySubstantialPresence: 'federal.tax-residency.substantial-presence-test',
  residencyResidentAlien: 'federal.tax-residency.resident-alien-status',
  residencyDualStatusYear: 'federal.tax-residency.dual-status-year',
  refundableCreditsQualifiedAlien:
    'federal.refundable-credits.eligible-to-receive-refunded-portion',
} as const;

export type ImmigrationTaxRuleKey =
  keyof typeof RULES_JAWN_IMMIGRATION_TAX_RULE_IDS;

export function evaluateImmigrationTaxRule(
  ruleKey: ImmigrationTaxRuleKey,
  facts: Record<string, unknown>,
  options: { on?: string; verify?: boolean } = {},
  configOverride?: RulesJawnConfig | null,
): Promise<SymbolicVerificationSummary> {
  return evaluateRuleJawn(
    {
      id: RULES_JAWN_IMMIGRATION_TAX_RULE_IDS[ruleKey],
      facts,
      on: options.on,
      verify: options.verify ?? true,
    },
    configOverride,
  );
}

export function resolveRulesJawnApprovalStatus(
  _hit: Pick<
    RulesJawnSearchHit,
    'id' | 'releaseVersion' | 'citations' | 'attestedQuotes'
  >,
): 'unapproved_reference_candidate' {
  // Federated rules-jawn hits are treated as unapproved by default until
  // cryptographic release-signature and quote-hash verification is configured.
  return 'unapproved_reference_candidate';
}

export const RULES_JAWN_FEDERAL_FORM_RULE_IDS = {
  cdccCreditAmount: 'federal.cdcc.credit-amount',
  hsaDeductionLimit: 'federal.hsa.deduction-limit',
  saversCreditAmount: 'federal.savers-credit.credit-amount',
  ptcNetCreditAmount: 'federal.ptc.net-credit-amount',
  scheduleAItemizedDeduction: 'federal.schedule-a.itemized-deduction',
} as const;

export type FederalFormRuleKey =
  keyof typeof RULES_JAWN_FEDERAL_FORM_RULE_IDS;

export function evaluateFederalFormRule(
  ruleKey: FederalFormRuleKey,
  facts: Record<string, unknown>,
  options: { on?: string; verify?: boolean } = {},
  configOverride?: RulesJawnConfig | null,
): Promise<SymbolicVerificationSummary> {
  return evaluateRuleJawn(
    {
      id: RULES_JAWN_FEDERAL_FORM_RULE_IDS[ruleKey],
      facts,
      on: options.on,
      verify: options.verify ?? true,
    },
    configOverride,
  );
}


