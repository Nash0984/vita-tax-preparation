/**
 * Authenticated semantic search and neurosymbolic Q&A routes over
 * vita_knowledge_chunks (PostgreSQL pgvector + FTS) and Nash0984/rules-jawn.
 *
 * Mounted at /api/vita/knowledge inside createVitaToolsRouter(), inheriting
 * requireAuth from VITA_API_ROUTE_AUTHORIZATION_BINDINGS in server/app.ts.
 *
 *   GET  /status  any signed-in user: corpus counts & provider status
 *   GET  /search  any signed-in user: hybrid FTS + pgvector + rules-jawn search
 *   POST /ask     any signed-in user: symbolic check + hybrid RAG + verified draft
 *   POST /sync    coordinator/admin: idempotent corpus & embedding sync (audited)
 *
 * Privacy: search queries and questions are never logged or echoed in errors.
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { ManualReviewRequiredError } from '@workspace/policy-parameters';
import {
  containsPersonalDetails,
  PERSONAL_DETAILS_MESSAGE,
} from '@shared/privacy';
import { audit } from '../../compliance/audit';
import { authContextFromRequest } from '../../filing/returnAccess';
import { requireRole } from '../../identity/rbac';
import {
  createGeminiKnowledgeProvider,
  type GeminiKnowledgeProvider,
} from './geminiProvider';
import { syncTenantKnowledgeCorpus } from './ingest';
import {
  getKnowledgeCorpusStatus,
  retrieveKnowledgeEvidence,
} from './retrieval';
import {
  evaluateRuleJawn,
  resolveRulesJawnConfig,
  verifyExplanationWithRulesJawn,
  verifyWithLocalCreditGateway,
  type ExplanationGateResult,
  type RulesJawnConfig,
  type SymbolicVerificationSummary,
} from './rulesJawnClient';
import {
  generateVerifiedKnowledgeAnswer,
  type AnswerVerificationResult,
} from './verification';

export const KNOWLEDGE_ASK_RATE_LIMIT = 30;
export const KNOWLEDGE_ASK_RATE_WINDOW_MS = 60_000;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_RULE_ID = /^[a-zA-Z0-9._:/-]{1,160}$/;

const jurisdictionSchema = z.enum(['US', 'PA', 'MD']);
const approvalStatusSchema = z.enum([
  'approved',
  'unapproved_reference_candidate',
]);
const taxYearSchema = z.coerce.number().int().min(2024).max(2026);
const limitSchema = z.coerce.number().int().min(1).max(20);

function containsPersonalDetailsInValue(value: unknown, depth = 0): boolean {
  if (depth > 4 || value === null || value === undefined) return false;
  if (typeof value === 'string') return containsPersonalDetails(value);
  if (Array.isArray(value)) {
    return value.some((item) => containsPersonalDetailsInValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((entry) =>
      containsPersonalDetailsInValue(entry, depth + 1),
    );
  }
  return false;
}

const searchQuerySchema = z
  .object({
    q: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? 'Type a question to search.'
            : 'Type one question to search.',
      })
      .trim()
      .min(1, 'Type a question to search.')
      .max(300, 'Use 300 characters or fewer.')
      .refine((value) => !containsPersonalDetails(value), {
        error: PERSONAL_DETAILS_MESSAGE,
      }),
    jurisdiction: jurisdictionSchema.optional(),
    taxYear: taxYearSchema.optional(),
    approvalStatus: approvalStatusSchema.optional(),
    limit: limitSchema.default(8),
  })
  .strict();

const localCreditFactsSchema = z
  .object({
    taxYear: z.number().int().min(2024).max(2026),
    filingStatus: z.string().trim().min(1).max(40),
    earnedIncome: z.number().finite().min(0).max(10_000_000),
    adjustedGrossIncome: z.number().finite().min(0).max(10_000_000),
    investmentIncome: z.number().finite().min(0).max(10_000_000),
    numberOfQualifyingChildren: z.number().int().min(0).max(10),
    numberOfOtherDependents: z.number().int().min(0).max(10),
    qualifiedEducationExpenses: z.number().finite().min(0).max(1_000_000).optional(),
    numberOfStudents: z.number().int().min(0).max(10).optional(),
    stateOfResidence: z.string().trim().min(2).max(2),
    usResidentMonths: z.number().int().min(0).max(12),
    ssn_verified: z.boolean(),
  })
  .strict()
  .refine((facts) => !containsPersonalDetailsInValue(facts), {
    error: PERSONAL_DETAILS_MESSAGE,
  });

const ruleEvaluationSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('rules_jawn'),
      ruleId: z
        .string()
        .trim()
        .regex(SAFE_RULE_ID, 'Use a valid rule identifier.'),
      facts: z
        .record(z.string(), z.unknown())
        .refine((facts) => !containsPersonalDetailsInValue(facts), {
          error: PERSONAL_DETAILS_MESSAGE,
        }),
      asOf: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verifyWithZ3: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      mode: z.literal('local_credit_gateway'),
      creditType: z.enum(['eitc', 'ctc', 'aoc']),
      facts: localCreditFactsSchema,
      proposedAmount: z.number().finite().min(0).max(100_000).optional(),
    })
    .strict(),
]);

const askBodySchema = z
  .object({
    question: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? 'Type a question to ask.'
            : 'Type one question to ask.',
      })
      .trim()
      .min(1, 'Type a question to ask.')
      .max(1000, 'Use 1000 characters or fewer.')
      .refine((value) => !containsPersonalDetails(value), {
        error: PERSONAL_DETAILS_MESSAGE,
      }),
    jurisdiction: jurisdictionSchema.optional(),
    taxYear: taxYearSchema.optional(),
    approvalStatus: approvalStatusSchema.optional(),
    limit: limitSchema.default(8),
    ruleEvaluation: ruleEvaluationSchema.optional(),
  })
  .strict();

export interface KnowledgeRouterDeps {
  geminiProvider?: GeminiKnowledgeProvider | null;
  rulesJawnConfig?: RulesJawnConfig | null;
}

function sendValidationError(
  req: Request,
  res: Response,
  error: z.ZodError,
): void {
  const firstMessage = error.issues[0]?.message ?? 'Check the highlighted fields.';
  const isPersonalDetails = error.issues.some(
    (issue) => issue.message === PERSONAL_DETAILS_MESSAGE,
  );
  res.status(400).json({
    error: {
      code: isPersonalDetails ? 'PERSONAL_DETAILS' : 'INVALID_INPUT',
      message: isPersonalDetails ? PERSONAL_DETAILS_MESSAGE : firstMessage,
      fields: error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
      requestId: req.requestId,
    },
  });
}

function resolveOptionalRulesJawn(
  override: RulesJawnConfig | null | undefined,
): RulesJawnConfig | null {
  if (override !== undefined) return override;
  try {
    return resolveRulesJawnConfig();
  } catch {
    return null;
  }
}

function resolveOptionalGemini(
  override: GeminiKnowledgeProvider | null | undefined,
): GeminiKnowledgeProvider | null {
  if (override !== undefined) return override;
  try {
    return createGeminiKnowledgeProvider();
  } catch {
    return null;
  }
}

export function createKnowledgeRouter(deps: KnowledgeRouterDeps = {}): Router {
  const router = Router();

  const askLimiter = rateLimit({
    windowMs: KNOWLEDGE_ASK_RATE_WINDOW_MS,
    limit: KNOWLEDGE_ASK_RATE_LIMIT,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many questions. Wait one minute, then try again.',
          requestId: req.requestId,
        },
      });
    },
  });

  router.get('/status', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = authContextFromRequest(req);
      const geminiProvider = resolveOptionalGemini(deps.geminiProvider);
      const rulesJawnConfig = resolveOptionalRulesJawn(deps.rulesJawnConfig);
      const status = await getKnowledgeCorpusStatus(ctx.tenantId, {
        geminiProvider,
        rulesJawnConfig,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (error) {
      next(error);
    }
  });

  router.get('/search', async (req: Request, res: Response, next: NextFunction) => {
    const parsed = searchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      sendValidationError(req, res, parsed.error);
      return;
    }
    try {
      const ctx = authContextFromRequest(req);
      const geminiProvider = resolveOptionalGemini(deps.geminiProvider);
      const rulesJawnConfig = resolveOptionalRulesJawn(deps.rulesJawnConfig);
      const result = await retrieveKnowledgeEvidence(
        ctx.tenantId,
        {
          query: parsed.data.q,
          jurisdiction: parsed.data.jurisdiction,
          taxYear: parsed.data.taxYear,
          approvalStatus: parsed.data.approvalStatus,
          limit: parsed.data.limit,
        },
        {
          geminiProvider,
          rulesJawnConfig,
        },
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        evidence: result.evidence,
        retrievalMode: result.retrievalMode,
        rulesJawnIncluded: result.rulesJawnIncluded,
        embeddingConfigured: Boolean(geminiProvider),
        rulesJawnConfigured: Boolean(rulesJawnConfig),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/ask',
    askLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = askBodySchema.safeParse(req.body);
      if (!parsed.success) {
        sendValidationError(req, res, parsed.error);
        return;
      }

      const geminiProvider = resolveOptionalGemini(deps.geminiProvider);
      const rulesJawnConfig = resolveOptionalRulesJawn(deps.rulesJawnConfig);
      const { ruleEvaluation } = parsed.data;

      try {
        const ctx = authContextFromRequest(req);
        let symbolicVerification: SymbolicVerificationSummary | null = null;

        if (ruleEvaluation?.mode === 'rules_jawn') {
          if (!rulesJawnConfig) {
            res.setHeader('Cache-Control', 'no-store');
            res.status(422).json({
              error: {
                code: 'RULES_JAWN_NOT_CONFIGURED',
                message:
                  'The rules-jawn engine is not configured on this server.',
                requestId: req.requestId,
              },
            });
            return;
          }
          symbolicVerification = await evaluateRuleJawn(
            {
              id: ruleEvaluation.ruleId,
              facts: ruleEvaluation.facts,
              on: ruleEvaluation.asOf,
              verify: ruleEvaluation.verifyWithZ3,
            },
            rulesJawnConfig,
          );
        } else if (ruleEvaluation?.mode === 'local_credit_gateway') {
          symbolicVerification = await verifyWithLocalCreditGateway(
            ruleEvaluation.creditType,
            ruleEvaluation.facts,
            ruleEvaluation.proposedAmount,
          );
        }

        const retrieval = await retrieveKnowledgeEvidence(
          ctx.tenantId,
          {
            query: parsed.data.question,
            jurisdiction: parsed.data.jurisdiction,
            taxYear: parsed.data.taxYear,
            approvalStatus: parsed.data.approvalStatus,
            limit: parsed.data.limit,
          },
          {
            geminiProvider,
            rulesJawnConfig,
          },
        );

        res.setHeader('Cache-Control', 'no-store');

        if (!geminiProvider) {
          res.json({
            status: 'provider_not_configured',
            answer: null,
            evidence: retrieval.evidence,
            retrievalMode: retrieval.retrievalMode,
            rulesJawnIncluded: retrieval.rulesJawnIncluded,
            symbolicVerification,
            explanationGate: null,
            verification: null,
            generationModel: null,
            embeddingModel: null,
          });
          return;
        }

        if (retrieval.evidence.length === 0 && !symbolicVerification) {
          res.json({
            status: 'no_matching_evidence',
            answer: null,
            evidence: [],
            retrievalMode: retrieval.retrievalMode,
            rulesJawnIncluded: retrieval.rulesJawnIncluded,
            symbolicVerification: null,
            explanationGate: null,
            verification: null,
            generationModel: geminiProvider.generationModel,
            embeddingModel: geminiProvider.embeddingModel,
          });
          return;
        }

        const checked = await generateVerifiedKnowledgeAnswer({
          question: parsed.data.question,
          evidence: retrieval.evidence,
          symbolic: symbolicVerification,
          generate: (prompt) => geminiProvider.generateGroundedDraft(prompt),
        });

        let status:
          | 'verified_answer'
          | 'no_matching_evidence'
          | 'verification_failed' = checked.status;
        let answer: string | null = checked.answer;
        let explanationGate: ExplanationGateResult | null = null;
        const verification: AnswerVerificationResult = checked.verification;

        if (
          status === 'verified_answer' &&
          answer &&
          ruleEvaluation?.mode === 'rules_jawn' &&
          rulesJawnConfig &&
          symbolicVerification &&
          symbolicVerification.attestedQuotes.length > 0
        ) {
          try {
            explanationGate = await verifyExplanationWithRulesJawn(
              {
                explanation: answer,
                ruleId: ruleEvaluation.ruleId,
                facts: ruleEvaluation.facts,
                on: ruleEvaluation.asOf,
                quotedExcerpts: symbolicVerification.attestedQuotes,
              },
              rulesJawnConfig,
            );
            if (!explanationGate.allowed) {
              status = 'verification_failed';
              answer = null;
            }
          } catch {
            explanationGate = {
              allowed: false,
              reasonCode: 'EXPLANATION_GATE_UNAVAILABLE',
              checked: [],
              notChecked: ['rules-jawn explanation gate'],
            };
            status = 'verification_failed';
            answer = null;
          }
        }

        res.json({
          status,
          answer,
          evidence: retrieval.evidence,
          retrievalMode: retrieval.retrievalMode,
          rulesJawnIncluded: retrieval.rulesJawnIncluded,
          symbolicVerification,
          explanationGate,
          verification,
          attempts: checked.attempts,
          generationModel: geminiProvider.generationModel,
          embeddingModel: geminiProvider.embeddingModel,
        });
      } catch (error) {
        if (error instanceof ManualReviewRequiredError) {
          res.status(422).json({
            error: {
              code: 'MANUAL_REVIEW_REQUIRED',
              reason: error.reason,
              message:
                'No approved rule value applies for those inputs. A person must review the rules first.',
              requestId: req.requestId,
            },
          });
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/sync',
    requireRole('vita_site_coordinator', 'admin'),
    audit('VITA_KNOWLEDGE_CORPUS_SYNC', 'knowledge_corpus'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ctx = authContextFromRequest(req);
        const geminiProvider = resolveOptionalGemini(deps.geminiProvider);
        const rulesJawnConfig = resolveOptionalRulesJawn(deps.rulesJawnConfig);
        const summary = await syncTenantKnowledgeCorpus(ctx.tenantId, {
          embedWithGemini: true,
          syncRulesJawn: true,
          geminiProvider,
          rulesJawnConfig,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json(summary);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
