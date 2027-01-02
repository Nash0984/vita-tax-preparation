/**
 * Unit tests for Gemini knowledge provider, rules-jawn client, grounded answer
 * verification, and knowledge API route guards.
 */

import express from 'express';
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERSONAL_DETAILS_MESSAGE } from '@shared/privacy';
import {
  DEFAULT_GENERATION_MODEL,
  KNOWLEDGE_EMBEDDING_DIMENSIONS,
  KNOWLEDGE_EMBEDDING_MODEL,
  createGeminiKnowledgeProvider,
  formatEmbeddingDocument,
  formatEmbeddingQuery,
  formatPgVector,
  resolveGenerationModel,
  validateEmbeddingVector,
  type GeminiClientLike,
} from '../../server/vita/knowledge/geminiProvider';
import {
  RULES_JAWN_FEDERAL_FORM_RULE_IDS,
  RULES_JAWN_IMMIGRATION_TAX_RULE_IDS,
  evaluateFederalFormRule,
  evaluateImmigrationTaxRule,
  evaluateRuleJawn,
  resolveRulesJawnApprovalStatus,
  resolveRulesJawnConfig,
  searchRulesJawn,
  verifyExplanationWithRulesJawn,
  verifyWithLocalCreditGateway,
} from '../../server/vita/knowledge/rulesJawnClient';
import {
  NOT_COVERED_SENTENCE,
  generateVerifiedKnowledgeAnswer,
  verifyGroundedAnswer,
} from '../../server/vita/knowledge/verification';
import { createKnowledgeRouter } from '../../server/vita/knowledge/knowledge.routes';
import type { KnowledgeEvidenceItem } from '../../server/vita/knowledge/retrieval';

function unitVector(activeIndex = 0, dims = KNOWLEDGE_EMBEDDING_DIMENSIONS): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[activeIndex] = 1;
  return vec;
}

const sampleEvidence: KnowledgeEvidenceItem[] = [
  {
    label: 'S1',
    id: 'vkc-1',
    sourceKey: 'pa:flat-rate',
    corpusKind: 'policy_parameter',
    jurisdiction: 'PA',
    taxYear: 2025,
    approvalStatus: 'approved',
    pubCode: 'PA-40',
    title: 'Pennsylvania personal income tax flat rate',
    sectionHeading: 'Tax rate',
    citation: '72 P.S. § 7302',
    ruleId: 'pa.income_tax.flat_rate',
    pageNumber: null,
    content:
      'Pennsylvania taxes eligible classes of income at a flat rate of 3.07%. The sample credit cap is $1,250 for eligible filers. "Pennsylvania flat income tax applies equally to taxable classes."',
    sourceUrl: 'https://www.pa.gov/agencies/revenue',
    effectiveFrom: '2025-01-01',
    verifiedAt: '2026-12-27',
    score: 0.032,
    retrievalSources: ['fts'],
  },
];

async function sendRequest(
  app: express.Express,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to start test server');
  }
  try {
    const res = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('geminiProvider', () => {
  it('formats query and document prefixes for gemini-embedding-2', () => {
    expect(formatEmbeddingQuery('PA flat rate')).toBe(
      'task: question answering | query: PA flat rate',
    );
    expect(formatEmbeddingQuery('task: retrieval | query: already')).toBe(
      'task: retrieval | query: already',
    );
    expect(formatEmbeddingDocument('PA-40 Guide', 'Rate is 3.07%.')).toBe(
      'title: PA-40 Guide | text: Rate is 3.07%.',
    );
  });

  it('swaps legacy or unknown generation models to gemini-helium', () => {
    expect(resolveGenerationModel('gemini-2.5-flash')).toBe(DEFAULT_GENERATION_MODEL);
    expect(resolveGenerationModel('gemini-4-argon')).toBe(DEFAULT_GENERATION_MODEL);
    expect(resolveGenerationModel('gemini-1.5-pro')).toBe(DEFAULT_GENERATION_MODEL);
    expect(resolveGenerationModel('gemini-2.0-flash')).toBe(DEFAULT_GENERATION_MODEL);
    expect(resolveGenerationModel('unknown-model')).toBe(DEFAULT_GENERATION_MODEL);
    expect(resolveGenerationModel('gemini-4-neon')).toBe('gemini-4-neon');
  });

  it('validates 1536 finite dimensions and formats pgvector literal', () => {
    expect(() => validateEmbeddingVector([1, 2, 3])).toThrow(/length/i);
    const bad = unitVector();
    bad[10] = Number.NaN;
    expect(() => validateEmbeddingVector(bad)).toThrow(/non-finite/i);
    const ok = formatPgVector(unitVector(0));
    expect(ok.startsWith('[1,0,')).toBe(true);
    expect(ok.endsWith(']')).toBe(true);
  });

  it('embeds each chunk individually and enforces store: false on interactions', async () => {
    const embedContent = vi.fn(async ({ contents }: { contents: string }) => ({
      embeddings: [{ values: unitVector(contents.includes('Second') ? 1 : 0) }],
    }));
    const createInteraction = vi.fn(async () => ({
      output_text: 'Draft response [S1]',
    }));
    const mockClient: GeminiClientLike = {
      models: { embedContent },
      interactions: { create: createInteraction },
    };

    const provider = createGeminiKnowledgeProvider({
      client: mockClient,
      generationModel: 'gemini-2.5-flash',
    });
    expect(provider).not.toBeNull();
    expect(provider!.embeddingModel).toBe(KNOWLEDGE_EMBEDDING_MODEL);
    expect(provider!.generationModel).toBe(DEFAULT_GENERATION_MODEL);

    const vectors = await provider!.embedDocuments([
      { title: 'First', content: 'First doc text' },
      { title: 'Second', content: 'Second doc text' },
    ]);
    expect(embedContent).toHaveBeenCalledTimes(2);
    expect(embedContent.mock.calls[0]?.[0].contents).toContain('title: First | text:');
    expect(embedContent.mock.calls[0]?.[0].config.outputDimensionality).toBe(
      KNOWLEDGE_EMBEDDING_DIMENSIONS,
    );
    expect(vectors[0]![0]).toBe(1);
    expect(vectors[1]![1]).toBe(1);

    const qVec = await provider!.embedQuery('What is PA tax?');
    expect(qVec[0]).toBe(1);
    expect(embedContent.mock.calls[2]?.[0].contents).toBe(
      'task: question answering | query: What is PA tax?',
    );

    const draft = await provider!.generateGroundedDraft({
      system: 'sys',
      user: 'usr',
    });
    expect(draft).toBe('Draft response [S1]');
    expect(createInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        model: DEFAULT_GENERATION_MODEL,
        store: false,
      }),
    );
  });
});

describe('rulesJawnClient', () => {
  const servers: http.Server[] = [];
  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function startMockRulesJawn(
    handler: http.RequestListener,
  ): Promise<string> {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bad addr');
    return `http://127.0.0.1:${addr.port}`;
  }

  it('enforces HTTPS outside localhost and rejects creds, query, and hash', () => {
    expect(resolveRulesJawnConfig({})).toBeNull();
    expect(
      resolveRulesJawnConfig({ RULES_JAWN_API_URL: 'https://rules.example.gov/' }),
    ).toEqual({ baseUrl: 'https://rules.example.gov', token: null });
    expect(
      resolveRulesJawnConfig({ RULES_JAWN_API_URL: 'http://127.0.0.1:4100' }),
    ).toEqual({ baseUrl: 'http://127.0.0.1:4100', token: null });
    expect(() =>
      resolveRulesJawnConfig({ RULES_JAWN_API_URL: 'http://rules.example.gov' }),
    ).toThrow(/HTTPS/i);
    expect(() =>
      resolveRulesJawnConfig({ RULES_JAWN_API_URL: 'https://user:pass@rules.example.gov' }),
    ).toThrow(/credentials/i);
    expect(() =>
      resolveRulesJawnConfig({ RULES_JAWN_API_URL: 'https://rules.example.gov?x=1' }),
    ).toThrow(/query/i);
  });

  it('parses search hits, maps Z3 statuses, and checks verify-explanation', async () => {
    const baseUrl = await startMockRulesJawn((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('rules-release-version', '2026.12');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/v1/rules') {
        res.end(
          JSON.stringify({
            rules: [
              {
                id: 'pa.tax_pa40.flat_rate',
                program: 'tax-pa40',
                jurisdiction: 'PA',
                title: 'PA-40 flat rate',
                summary: 'Flat 3.07% tax rate.',
                firstEffective: '2025-01-01',
              },
            ],
          }),
        );
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/v1/rules/')) {
        res.end(
          JSON.stringify({
            inForceVersion: 0,
            rule: {
              versions: [
                {
                  effective_from: '2025-01-01',
                  legal_basis: [
                    {
                      citation: '72 P.S. § 7302',
                      quote: 'Tax imposed at 3.07%.',
                      quote_sha256: 'abc123',
                    },
                  ],
                },
              ],
            },
          }),
        );
        return;
      }
      if (req.method === 'POST' && url.pathname.endsWith('/evaluate')) {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          const payload = JSON.parse(raw) as { id?: string; verify?: boolean; facts?: { mode?: string } };
          const mode = payload.facts?.mode ?? 'verified';
          const verification =
            mode === 'not_configured'
              ? { reasonCode: 'Z3_NOT_CONFIGURED' }
              : mode === 'disagree'
                ? { reasonCode: 'ENGINES_DISAGREE', jsAgreement: false }
                : mode === 'unsupported'
                  ? { reasonCode: 'SOLVER_UNSUPPORTED' }
                  : { jsAgreement: true, solver: { uniqueness: 'unsat', proofChecked: true } };
          res.end(
            JSON.stringify({
              status: 'resolved',
              value: 0.0307,
              trace: [{ rule: 'pa.tax_pa40.flat_rate' }],
              verification,
              rule: { quoteHashes: [{ quote: 'Tax imposed at 3.07%.' }] },
            }),
          );
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/v1/verify-explanation') {
        res.end(
          JSON.stringify({
            allowed: true,
            checked: ['quoteHashes'],
            notChecked: [],
            proofDigest: 'sha256:deadbeef',
            attestedQuoteCount: 1,
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });

    const config = { baseUrl, token: 'synthetic-token' };
    const hits = await searchRulesJawn({ q: 'pa40', jurisdiction: 'PA' }, config);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.citations).toEqual(['72 P.S. § 7302']);
    expect(hits[0]!.attestedQuotes[0]?.quote).toBe('Tax imposed at 3.07%.');

    const verified = await evaluateRuleJawn(
      { id: 'pa.tax_pa40.flat_rate', facts: { mode: 'verified' }, verify: true },
      config,
    );
    expect(verified.z3Status).toBe('verified');
    expect(verified.z3Checked).toBe(true);
    expect(verified.proofChecked).toBe(true);

    const noZ3 = await evaluateRuleJawn(
      { id: 'pa.tax_pa40.flat_rate', facts: { mode: 'not_configured' }, verify: true },
      config,
    );
    expect(noZ3.z3Status).toBe('not_configured');
    expect(noZ3.z3Checked).toBe(false);

    const disagree = await evaluateRuleJawn(
      { id: 'pa.tax_pa40.flat_rate', facts: { mode: 'disagree' }, verify: true },
      config,
    );
    expect(disagree.z3Status).toBe('disagreement');

    const unsupported = await evaluateRuleJawn(
      { id: 'pa.tax_pa40.flat_rate', facts: { mode: 'unsupported' }, verify: true },
      config,
    );
    expect(unsupported.z3Status).toBe('unsupported');

    const notReq = await evaluateRuleJawn(
      { id: 'pa.tax_pa40.flat_rate', facts: { mode: 'verified' }, verify: false },
      config,
    );
    expect(notReq.z3Status).toBe('not_requested');

    const gate = await verifyExplanationWithRulesJawn(
      {
        explanation: 'Pennsylvania rate is 3.07%. [S1]',
        ruleId: 'pa.tax_pa40.flat_rate',
        facts: {},
        quotedExcerpts: ['Tax imposed at 3.07%.'],
      },
      config,
    );
    expect(gate.allowed).toBe(true);
    expect(gate.proofDigest).toBe('sha256:deadbeef');
  });

  it('dispatches evaluateImmigrationTaxRule to canonical rules-jawn IDs with verify: true', async () => {
    const seen: Array<{ path: string; body: Record<string, unknown> }> = [];
    const baseUrl = await startMockRulesJawn((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        seen.push({
          path: req.url ?? '',
          body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
        });
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            status: 'resolved',
            value: 50000,
            trace: [],
            verification: {
              jsAgreement: true,
              solver: { uniqueness: 'unsat', proofChecked: true },
            },
          }),
        );
      });
    });

    const config = { baseUrl, token: null };
    const result = await evaluateImmigrationTaxRule(
      'ctcCreditBeforeTaxLimitWithSsn',
      {
        filing_status: 'single',
        taxpayer_has_valid_ssn: true,
        spouse_has_valid_ssn: false,
        children_under_17_with_valid_ssn: 0,
        children_under_17_without_valid_ssn: 1,
        other_nonchild_dependents: 0,
        modified_adjusted_gross_income: 6000000,
      },
      { on: '2026-12-31' },
      config,
    );
    expect(RULES_JAWN_IMMIGRATION_TAX_RULE_IDS.ctcCreditBeforeTaxLimitWithSsn).toBe(
      'federal.ctc.credit-before-tax-limit-with-ssn',
    );
    expect(RULES_JAWN_IMMIGRATION_TAX_RULE_IDS.eitcCreditAmountWithSsn).toBe(
      'federal.eitc.credit-amount-with-ssn-eligibility',
    );
    expect(RULES_JAWN_IMMIGRATION_TAX_RULE_IDS.itinIsExpired).toBe(
      'federal.itin.is-expired',
    );
    expect(RULES_JAWN_IMMIGRATION_TAX_RULE_IDS.residencySubstantialPresence).toBe(
      'federal.tax-residency.substantial-presence-test',
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]!.path).toBe(
      '/v1/rules/federal.ctc.credit-before-tax-limit-with-ssn/evaluate',
    );
    expect(seen[0]!.body).toMatchObject({
      on: '2026-12-31',
      verify: true,
    });
    expect(result.value).toBe(50000);
    expect(result.z3Status).toBe('verified');
  });

  it('dispatches evaluateFederalFormRule to canonical rules-jawn IDs with verify: true', async () => {
    const seen: Array<{ path: string; body: Record<string, unknown> }> = [];
    const baseUrl = await startMockRulesJawn((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        seen.push({
          path: req.url ?? '',
          body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
        });
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            status: 'resolved',
            value: 50000,
            trace: [],
            verification: {
              jsAgreement: true,
              solver: { uniqueness: 'unsat', proofChecked: true },
            },
          }),
        );
      });
    });

    const config = { baseUrl, token: null };
    const result = await evaluateFederalFormRule(
      'cdccCreditAmount',
      {
        qualifying_persons_count: 1,
        care_expenses_paid: 250000,
        taxpayer_earned_income: 3500000,
        spouse_earned_income: 0,
        is_married_filing_jointly: false,
        adjusted_gross_income: 3500000,
      },
      { on: '2026-12-31' },
      config,
    );
    expect(RULES_JAWN_FEDERAL_FORM_RULE_IDS.cdccCreditAmount).toBe(
      'federal.cdcc.credit-amount',
    );
    expect(RULES_JAWN_FEDERAL_FORM_RULE_IDS.hsaDeductionLimit).toBe(
      'federal.hsa.deduction-limit',
    );
    expect(RULES_JAWN_FEDERAL_FORM_RULE_IDS.saversCreditAmount).toBe(
      'federal.savers-credit.credit-amount',
    );
    expect(RULES_JAWN_FEDERAL_FORM_RULE_IDS.ptcNetCreditAmount).toBe(
      'federal.ptc.net-credit-amount',
    );
    expect(RULES_JAWN_FEDERAL_FORM_RULE_IDS.scheduleAItemizedDeduction).toBe(
      'federal.schedule-a.itemized-deduction',
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]!.path).toBe('/v1/rules/federal.cdcc.credit-amount/evaluate');
    expect(seen[0]!.body).toMatchObject({
      on: '2026-12-31',
      verify: true,
    });
    expect(result.value).toBe(50000);
    expect(result.z3Status).toBe('verified');
  });

  it('always classifies federated rules-jawn hits as unapproved_reference_candidate without cryptographic verification', () => {
    expect(
      resolveRulesJawnApprovalStatus({
        id: 'federal.ctc.credit-before-tax-limit-with-ssn',
        releaseVersion: '2027.01',
        citations: ['26 U.S.C. § 24(h)(4)'],
        attestedQuotes: [
          {
            citation: '26 U.S.C. § 24(h)(4)',
            quote: 'Partial credit allowed for certain other dependents.',
            quoteSha256: 'abc123',
            url: 'https://uscode.house.gov/us/usc/t26/s24/',
          },
        ],
      }),
    ).toBe('unapproved_reference_candidate');
  });

  it('reports z3Checked: false for local neurosymbolic credit gateway', async () => {
    const result = await verifyWithLocalCreditGateway('eitc', {
      taxYear: 2025,
      filingStatus: 'single',
      earnedIncome: 20_000,
      adjustedGrossIncome: 20_000,
      investmentIncome: 0,
      numberOfQualifyingChildren: 1,
      numberOfOtherDependents: 0,
      stateOfResidence: 'PA',
      usResidentMonths: 12,
      ssn_verified: true,
    }, 1000);
    expect(result.engine).toBe('local-neurosymbolic-gateway');
    expect(result.z3Checked).toBe(false);
    expect(result.z3Status).toBe('not_configured');
  });
});

describe('verification', () => {
  it('passes valid cited lines with verbatim figures and quotes', () => {
    const answer =
      'Pennsylvania taxes income at 3.07% with a $1,250 cap and says "Pennsylvania flat income tax applies equally to taxable classes." [S1]';
    const res = verifyGroundedAnswer(answer, sampleEvidence);
    expect(res.passed).toBe(true);
    expect(res.checkedFigures).toEqual(expect.arrayContaining(['3.07%', '$1,250']));
  });

  it('rejects uncited lines, unknown citations, unverified figures, and altered quotes', () => {
    expect(verifyGroundedAnswer('Missing citation entirely.', sampleEvidence).passed).toBe(false);
    expect(verifyGroundedAnswer('Wrong citation label [S9].', sampleEvidence).unknownCitations).toEqual(['S9']);
    expect(verifyGroundedAnswer('The rate is 4.5% and cap is $9,999. [S1]', sampleEvidence).unverifiedFigures).toEqual(['$9,999', '4.5%']);
    expect(
      verifyGroundedAnswer('It says "this quote was definitely altered here." [S1]', sampleEvidence).failedQuotes,
    ).toHaveLength(1);
  });

  it('retries once and fails closed when draft stays unverified', async () => {
    const generate = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('Uncited draft with 9.99% rate')
      .mockResolvedValueOnce('Still bad 8.88% rate [S1]');
    const out = await generateVerifiedKnowledgeAnswer({
      question: 'What is the PA rate?',
      evidence: sampleEvidence,
      generate,
    });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(out.status).toBe('verification_failed');
    expect(out.answer).toBeNull();
    expect(out.attempts).toBe(2);
  });

  it('returns no_matching_evidence for the exact not-covered sentence', async () => {
    const out = await generateVerifiedKnowledgeAnswer({
      question: 'Unrelated topic',
      evidence: sampleEvidence,
      generate: async () => NOT_COVERED_SENTENCE,
    });
    expect(out.status).toBe('no_matching_evidence');
    expect(out.answer).toBeNull();
    expect(out.attempts).toBe(1);
  });
});

describe('knowledge.routes guards', () => {
  function makeApp(role: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { user: { id: string; role: string; tenantId: string }; tenant: { tenantId: string } }).user = {
        id: 'u1',
        role,
        tenantId: 'tenant-unit',
      };
      (req as unknown as { tenant: { tenantId: string } }).tenant = {
        tenantId: 'tenant-unit',
      };
      next();
    });
    app.use(
      '/api/vita/knowledge',
      createKnowledgeRouter({
        geminiProvider: null,
        rulesJawnConfig: null,
      }),
    );
    return app;
  }

  it('refuses SSN/email/phone in GET /search and POST /ask without echoing input', async () => {
    const app = makeApp('vita_preparer');
    const ssn = '900-70-0001';
    const searchRes = await sendRequest(
      app,
      'GET',
      `/api/vita/knowledge/search?q=${encodeURIComponent(`check ${ssn}`)}`,
    );
    expect(searchRes.status).toBe(400);
    expect((searchRes.json.error as { code: string; message: string }).code).toBe(
      'PERSONAL_DETAILS',
    );
    expect((searchRes.json.error as { message: string }).message).toBe(
      PERSONAL_DETAILS_MESSAGE,
    );
    expect(JSON.stringify(searchRes.json)).not.toContain(ssn);

    const askRes = await sendRequest(app, 'POST', '/api/vita/knowledge/ask', {
      question: 'email test@example.org for status',
    });
    expect(askRes.status).toBe(400);
    expect((askRes.json.error as { code: string }).code).toBe('PERSONAL_DETAILS');
    expect(JSON.stringify(askRes.json)).not.toContain('test@example.org');
  });

  it('returns 403 on POST /sync for non-coordinator roles', async () => {
    const taxpayerApp = makeApp('taxpayer');
    const preparerApp = makeApp('vita_preparer');
    expect((await sendRequest(taxpayerApp, 'POST', '/api/vita/knowledge/sync', {})).status).toBe(403);
    expect((await sendRequest(preparerApp, 'POST', '/api/vita/knowledge/sync', {})).status).toBe(403);
  });

  it('fails closed with 422 when rules_jawn mode is requested without configuration', async () => {
    const app = makeApp('vita_preparer');
    const res = await sendRequest(app, 'POST', '/api/vita/knowledge/ask', {
      question: 'Check PA-40 flat rate',
      ruleEvaluation: {
        mode: 'rules_jawn',
        ruleId: 'pa.tax_pa40.flat_rate',
        facts: { income: 30000 },
        verifyWithZ3: true,
      },
    });
    expect(res.status).toBe(422);
    expect((res.json.error as { code: string }).code).toBe('RULES_JAWN_NOT_CONFIGURED');
  });
});
