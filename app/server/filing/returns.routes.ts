import { isUsStateCode } from '@shared/usStates';
import { DirectDepositReentryRequiredError, sealDirectDepositInForm1040Data } from './directDepositCrypto';
import { toReturnDetail, toReturnSummary } from '../vita/tools/returnSummary';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { storage } from '../intake/storage';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { audit, recordRequiredDenialAudit } from '../compliance/audit';
import { voidFilingApprovals, jointCopyMayBeGiven } from '../filing/consentSignature.service';
import { db } from '../platform/db';
import { users } from '@shared/schema';
import { and, eq } from 'drizzle-orm';
import {
  authorizeReturn,
  authContextFromRequest,
  SENT_RETURN_STATUSES,
} from '../filing/returnAccess';
import {
  vitaTaxRulesEngine,
  type VITATaxInput,
} from '../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { PDFDocument } from 'pdf-lib';
import {
  buildReturnDocumentData,
  numberValue,
  record,
} from './returnDocumentData';
import { Form1040Generator } from '../tax/form1040Generator';
import { Form502Generator } from '../tax/form502Generator';
import { eFileIsOpenFor } from '@shared/taxYears';
import { storedForm1040For2025 } from '@shared/form1040For2025';
import { storedForm1040For2026 } from '@shared/form1040For2026';
import type { ClientAnswers2026 } from '@shared/clientQuestions2026';
import { calculateAndStore2026Return } from './calculate2026Return';
import { clientQuestionsStatus, saveClientAnswers } from './clientAnswers';
import { form1040ReturnFacts, ReturnFactsMissingError } from './form1040ReturnFacts';
import { figuresToStoreFor2025, TAX_YEAR_2025 } from './taxYear2025Return';
import { TAX_YEAR_2026 } from './taxYear2026Return';

const router = Router();

router.use(requireAuth);

const STAFF_ROLES = [
  'vita_preparer',
  'vita_quality_reviewer',
  'vita_site_coordinator',
  'admin',
] as const;


async function combinePdfBuffers(buffers: Buffer[]): Promise<Buffer> {
  const combined = await PDFDocument.create();
  for (const buffer of buffers) {
    const source = await PDFDocument.load(buffer);
    const pages = await combined.copyPages(source, source.getPageIndices());
    pages.forEach((page) => combined.addPage(page));
  }
  return Buffer.from(await combined.save());
}

// GET /api/returns -> { returns: [...] }
// Taxpayers see only their OWN returns; staff see tenant-scoped returns.
router.get('/', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const filter =
      ctx.role === 'taxpayer'
        ? { tenantId: ctx.tenantId, partyUserId: ctx.userId }
        : ctx.role === 'vita_preparer'
          ? { tenantId: ctx.tenantId, assignedVolunteerId: ctx.userId }
          : { tenantId: ctx.tenantId };
    const rows = await storage.getFederalTaxReturns(filter);
    // A list carries no Form 1040 data and no XML. Detail routes do.
    res.json({ returns: rows.map((row) => toReturnSummary(row, ctx.userId)) });
  } catch (err) {
    next(err);
  }
});

// GET /api/returns/:id/pdf -> printable taxpayer copy (1040 + 502 when present)
router.get(
  '/:id/pdf',
  audit('VITA_RETURN_PDF_EXPORT', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const federalReturn = await authorizeReturn(
        ctx,
        req.params.id as string,
        {
          allowTaxpayerOwner: true,
          allowSpouse: true,
          roles: [...STAFF_ROLES],
          action: 'return_pdf_export',
        },
      );
      // Pub 5838 5-5: on a joint return both spouses sign before a copy is given.
      // Staff print drafts for review and are not held back.
      if (
        ctx.role === 'taxpayer' &&
        !(await jointCopyMayBeGiven(federalReturn, federalReturn.tenantId))
      ) {
        res.status(409).json({
          error: {
            code: 'SPOUSE_SIGNATURE_REQUIRED',
            message: 'Both spouses must sign before a copy of a joint return is given.',
            requestId: req.requestId,
          },
        });
        return;
      }
      if (
        !federalReturn.form1040Data ||
        typeof federalReturn.form1040Data !== 'object'
      ) {
        res.status(422).json({
          error: {
            code: 'RETURN_NOT_READY',
            message:
              'This return does not have completed tax information to print yet',
            requestId: req.requestId,
          },
        });
        return;
      }

      const marylandReturn = await storage.getMarylandTaxReturnByFederalId(
        federalReturn.id,
      );
      const data = buildReturnDocumentData(federalReturn, marylandReturn);
      const federalPdf = await new Form1040Generator().generateForm1040(
        data.personalInfo,
        data.taxInput,
        data.taxResult,
        {
          taxYear: federalReturn.taxYear,
          ...(eFileIsOpenFor(federalReturn.taxYear) ? {} : { includeWatermark: true }),
          form1040For2025: storedForm1040For2025(federalReturn.form1040Data) ?? undefined,
          form1040For2026: storedForm1040For2026(federalReturn.form1040Data) ?? undefined,
        },
      );
      const pdfs = [federalPdf];
      if (marylandReturn && data.mdPersonalInfo && data.mdInput) {
        const marylandPdf = await new Form502Generator().generateForm502(
          data.mdPersonalInfo,
          data.taxInput,
          data.taxResult,
          data.mdInput,
          { taxYear: federalReturn.taxYear },
        );
        pdfs.push(marylandPdf.pdf);
      }
      const combined = await combinePdfBuffers(pdfs);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="tax-return-${federalReturn.taxYear}.pdf"`,
      );
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(combined);
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/returns/:id/spouse { spouseUsername } -> { return }
// Staff link the spouse's own taxpayer account to a married filing jointly return.
// That account gives the spouse signature (Pub 5838 5-5). Linking changes who
// signs, so earlier XML, review and signatures lapse.
const spouseLinkBody = z.object({ spouseUsername: z.string().trim().min(1).max(255) }).strict();

router.post(
  '/:id/spouse',
  requireRole('vita_preparer', 'vita_site_coordinator', 'admin'),
  audit('VITA_RETURN_SPOUSE_LINKED', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: false,
        roles: ['vita_preparer', 'vita_site_coordinator', 'admin'],
        action: 'return_link_spouse',
      });
      const parsed = spouseLinkBody.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'spouseUsername is required', requestId: req.requestId } });
        return;
      }
      if (refuseLockedReturn(req, res, ret.efileStatus)) return;
      if (ret.filingStatus !== 'married_joint') {
        res.status(422).json({ error: { code: 'NOT_JOINT_RETURN', message: 'Only a married filing jointly return has a spouse.', requestId: req.requestId } });
        return;
      }
      const [account] = await db
        .select()
        .from(users)
        .where(and(eq(users.tenantId, ret.tenantId), eq(users.username, parsed.data.spouseUsername)))
        .limit(1);
      // One answer for every unusable account, so the reply does not show which names exist.
      if (!account || account.role !== 'taxpayer' || !account.active || account.id === ret.taxpayerUserId) {
        res.status(422).json({ error: { code: 'SPOUSE_ACCOUNT_INVALID', message: 'The spouse needs their own active taxpayer account, different from the filer.', requestId: req.requestId } });
        return;
      }
      await storage.updateFederalTaxReturn(ret.id, { spouseUserId: account.id });
      await voidFilingApprovals(ret.id, ret.tenantId);
      const updated = await storage.getFederalTaxReturn(ret.id);
      res.json({ return: updated ? toReturnDetail(updated, ctx.role) : null });
    } catch (err) {
      next(err);
    }
  },
);

// The fields a preparer may set when creating a return. E-file status,
// generated XML, review records and calculated figures come from their own
// server steps, never from the request body.
const newReturnFields = z
  .object({
    intakeSessionId: z.string().trim().min(1).max(128),
    taxYear: z.number().int().min(2000).max(2100),
    filingStatus: z.string().max(32).nullable(),
    form1040Data: z.record(z.string(), z.unknown()).nullable(),
  })
  .partial()
  // The tax year must be stated: the column default would file a 2024 return.
  // The intake session names the owner, so it is required too.
  .required({ intakeSessionId: true, taxYear: true })
  .strict();

// A return queued for or sent to the IRS cannot change here; corrections
// go through POST /api/efile/:id/correct.
const RETURN_STATUSES_LOCKED_FOR_EDIT = new Set(SENT_RETURN_STATUSES);

// The only return fields a preparer may set directly. Calculated figures,
// e-file status, ownership and review records are set by their own steps.
const editableReturnFields = z
  .object({
    filingStatus: z.string().max(32).nullable(),
    taxYear: z.number().int().min(2000).max(2100),
    form1040Data: z.record(z.string(), z.unknown()).nullable(),
  })
  .partial()
  .strict();

/** The form lines come only from the calculation, never from the request body. */
function withoutFiguredLines<T extends { form1040Data?: Record<string, unknown> | null }>(
  content: T,
  previousForm1040Data?: unknown,
): T {
  if (!content.form1040Data) return content;
  const { form1040For2025: _figured2025, form1040For2026: _figured2026, ...entered } = content.form1040Data;
  const previous =
    previousForm1040Data && typeof previousForm1040Data === 'object'
      ? (previousForm1040Data as Record<string, unknown>)
      : null;
  return { ...content, form1040Data: sealDirectDepositInForm1040Data(entered, previous) ?? entered };
}

/** 422 when a masked bank number matches nothing saved. True when the error was answered. */
function answeredDirectDepositReentry(err: unknown, req: Request, res: Response): boolean {
  if (!(err instanceof DirectDepositReentryRequiredError)) return false;
  res.status(422).json({ error: { code: err.code, message: err.message, requestId: req.requestId } });
  return true;
}

function refuseReturnFields(
  req: Request,
  res: Response,
  error: z.ZodError,
  message: string,
): void {
  res.status(422).json({
    error: {
      code: 'RETURN_FIELDS_NOT_EDITABLE',
      message,
      details: error.issues.map((i) => i.path.join('.') || i.message),
      requestId: req.requestId,
    },
  });
}

function refuseLockedReturn(
  req: Request,
  res: Response,
  efileStatus: string,
): boolean {
  if (!RETURN_STATUSES_LOCKED_FOR_EDIT.has(efileStatus)) return false;
  res.status(409).json({
    error: {
      code: 'RETURN_LOCKED_FOR_EFILE',
      message:
        'This return is queued for or sent to the IRS. Use the correction step to change it.',
      requestId: req.requestId,
    },
  });
  return true;
}

// GET /api/returns/:id -> { return }
router.get('/:id', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const ret = await authorizeReturn(ctx, req.params.id as string, {
      allowTaxpayerOwner: true,
      roles: [...STAFF_ROLES],
      action: 'return_get',
    });
    res.json({ return: toReturnDetail(ret, ctx.role) });
  } catch (err) {
    next(err);
  }
});

// POST /api/returns -> { return }
router.post(
  '/',
  requireRole('vita_preparer', 'vita_site_coordinator', 'admin'),
  audit('VITA_RETURN_CREATE', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const parsed = newReturnFields.safeParse(req.body ?? {});
      if (!parsed.success) {
        refuseReturnFields(
          req,
          res,
          parsed.error,
          'A new return needs intakeSessionId and taxYear and takes only those, filingStatus and form1040Data.',
        );
        return;
      }
      const { intakeSessionId, ...content } = parsed.data;
      const intakeSession = await storage.getIntakeSessionForTenant(
        intakeSessionId,
        ctx.tenantId,
      );
      if (
        !intakeSession ||
        (ctx.role === 'vita_preparer' &&
          intakeSession.assignedVolunteerId !== ctx.userId)
      ) {
        await recordRequiredDenialAudit(req, {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          action: 'VITA_RETURN_ACCESS_DENIED',
          resourceType: 'intake_session',
          resourceId: intakeSessionId,
          outcome: 'denied',
          details: {
            reason: intakeSession
              ? 'intake_session_not_assigned_to_preparer'
              : 'intake_session_not_found',
          },
        });
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Intake session not found',
            requestId: req.requestId,
          },
        });
        return;
      }
      // The return owner comes from the intake record, never from the caller.
      const ret = await storage.createFederalTaxReturn({
        ...withoutFiguredLines(content),
        intakeSessionId,
        taxpayerUserId: intakeSession.taxpayerUserId ?? null,
        tenantId: ctx.tenantId,
      });
      res.status(201).json({ return: toReturnDetail(ret, ctx.role) });
    } catch (err) {
      if (answeredDirectDepositReentry(err, req, res)) return;
      next(err);
    }
  },
);

// PATCH /api/returns/:id -> { return }
router.patch(
  '/:id',
  requireRole('vita_preparer', 'vita_site_coordinator', 'admin'),
  audit('VITA_RETURN_UPDATE', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const existing = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: false,
        roles: ['vita_preparer', 'vita_site_coordinator', 'admin'],
        action: 'return_update',
      });
      if (refuseLockedReturn(req, res, existing.efileStatus)) return;
      const parsed = editableReturnFields.safeParse(req.body ?? {});
      if (!parsed.success) {
        refuseReturnFields(
          req,
          res,
          parsed.error,
          'Only filingStatus, taxYear and form1040Data can be changed here.',
        );
        return;
      }
      // Any content change makes the calculated figures stale; the return is
      // recalculated. voidFilingApprovals clears the XML and the preparer
      // attestation, so the return needs new XML, a new review and a new
      // signature before the e-file queue accepts it.
      const { generatedXml: _staleXml, ...review } =
        (existing.qualityReview as Record<string, unknown> | null) ?? {};
      await storage.updateFederalTaxReturn(existing.id, {
        ...withoutFiguredLines(parsed.data, existing.form1040Data),
        qualityReview: review,
        adjustedGrossIncome: null,
        taxableIncome: null,
        totalTax: null,
        refundAmount: null,
      });
      await voidFilingApprovals(existing.id, existing.tenantId);
      const ret = await storage.getFederalTaxReturn(existing.id);
      res.json({ return: ret ? toReturnDetail(ret, ctx.role) : null });
    } catch (err) {
      if (answeredDirectDepositReentry(err, req, res)) return;
      next(err);
    }
  },
);

// POST /api/returns/:id/calculate -> { return, calculation }
router.post(
  '/:id/calculate',
  requireRole('vita_preparer', 'vita_site_coordinator', 'admin'),
  audit('VITA_RETURN_UPDATE', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: false,
        roles: ['vita_preparer', 'vita_site_coordinator', 'admin'],
        action: 'return_calculate',
      });
      if (refuseLockedReturn(req, res, ret.efileStatus)) return;

      const data = (ret.form1040Data as Record<string, any>) || {};
      const income = data.income || {};
      const investmentIncome =
        Number(income.interest ?? 0) + Number(income.dividends ?? 0);
      // The state on the address decides which calculation runs. A county name never selects
      // Maryland by itself: Montgomery is a county in Maryland, Pennsylvania and Ohio.
      //   MD address: Maryland tax, using address.county or the legacy marylandCounty. No county is refused.
      //   Blank state: the legacy marylandCounty field alone selects Maryland. Otherwise federal only.
      //   A state that is not a 2 letter code ("Maryland"): refused, so it is never read as "not MD".
      //   Any other state: federal only. The legacy marylandCounty field there is a conflict and is refused.
      const state = String(data.address?.state ?? '').trim().toUpperCase();
      const legacyCounty = String(data.marylandCounty ?? '').trim();
      const addressCounty = String(data.address?.county ?? '').trim();
      if (state !== '' && !isUsStateCode(state)) {
        res.status(422).json({
          error: {
            code: 'STATE_NOT_RECOGNIZED',
            message: `The address state "${String(data.address?.state ?? '').trim().slice(0, 40)}" is not a 2 letter state code. Use the code, for example MD or PA, so the right state tax runs.`,
            requestId: req.requestId,
          },
        });
        return;
      }
      if (state !== '' && state !== 'MD' && legacyCounty !== '') {
        res.status(422).json({
          error: {
            code: 'STATE_COUNTY_CONFLICT',
            message: `The return names a Maryland county but the address state is ${state}. Fix the state or remove the Maryland county.`,
            requestId: req.requestId,
          },
        });
        return;
      }
      // Maryland has not published every 2026 amount, so a 2026 Maryland return gets federal figures only.
      if (ret.taxYear === TAX_YEAR_2026) {
        const calculation = await calculateAndStore2026Return(ret);
        const updated = await storage.getFederalTaxReturn(ret.id);
        res.json({ return: updated ? toReturnDetail(updated, ctx.role) : null, calculation });
        return;
      }
      const county = state === 'MD' ? addressCounty || legacyCounty : state === '' ? legacyCounty : '';
      if (!county && state === 'MD') {
        res.status(422).json({
          error: {
            code: 'MARYLAND_COUNTY_REQUIRED',
            message: 'A Maryland address needs its county before Maryland tax can be calculated.',
            requestId: req.requestId,
          },
        });
        return;
      }
      const marylandFacts = {
        marylandCounty: county,
        marylandResidentMonths: Number(data.marylandResidentMonths ?? 12),
      };
      const input: VITATaxInput = ret.taxYear === TAX_YEAR_2025
        ? { ...form1040ReturnFacts(ret, TAX_YEAR_2025), ...marylandFacts }
        : {
            filingStatus: (ret.filingStatus ||
              'single') as VITATaxInput['filingStatus'],
            taxYear: ret.taxYear,
            wages: Number(income.w2Income ?? income.wages ?? 0),
            // Interest and dividends, and any other taxable income the preparer entered (cents).
            otherIncome: investmentIncome + Number(income.otherIncome ?? 0),
            investmentIncome,
            selfEmploymentIncome: income.selfEmploymentIncome
              ? Number(income.selfEmploymentIncome)
              : undefined,
            businessExpenses: income.businessExpenses
              ? Number(income.businessExpenses)
              : undefined,
            numberOfQualifyingChildren: Number(
              data.numberOfQualifyingChildren ?? data.dependents?.length ?? 0,
            ),
            dependents: Number(
              Array.isArray(data.dependents)
                ? data.dependents.length
                : (data.dependents ?? 0),
            ),
            ...marylandFacts,
          };

      const calc = county
        ? { ...(await vitaTaxRulesEngine.calculateTax(input)), stateSupport: 'maryland' as const }
        : await (async () => {
            const { marylandCounty: _county, marylandResidentMonths: _months, ...federalInput } = input;
            const federalTax = await vitaTaxRulesEngine.calculateFederalOnly(federalInput);
            // Before tax withheld: totalFederalTax is negative when the credits are more than the tax.
            return {
              federalTax,
              totalRefund: federalTax.totalFederalTax < 0 ? Math.abs(federalTax.totalFederalTax) : 0,
              stateSupport: 'federal_only' as const,
            };
          })();

      const { form1040 } = calc.federalTax;
      const figures2025 = form1040?.taxYear === TAX_YEAR_2025 ? figuresToStoreFor2025(form1040) : null;
      await storage.updateFederalTaxReturn(
        ret.id,
        figures2025
          ? {
              // The federal lines alone. Maryland tax is not part of the Form 1040 refund.
              ...figures2025.columns,
              form1040Data: { ...record(ret.form1040Data), form1040For2025: figures2025.stored },
            }
          : {
              adjustedGrossIncome: calc.federalTax.adjustedGrossIncome,
              taxableIncome: calc.federalTax.taxableIncome,
              totalTax: calc.federalTax.totalFederalTax,
              refundAmount: calc.totalRefund,
            },
      );
      // New totals change the filing; earlier XML, review and signature lapse.
      await voidFilingApprovals(ret.id, ret.tenantId);
      const updated = await storage.getFederalTaxReturn(ret.id);

      res.json({ return: updated ? toReturnDetail(updated, ctx.role) : null, calculation: calc });
    } catch (err) {
      if (err instanceof ReturnFactsMissingError) {
        res.status(422).json({ error: { code: err.code, message: err.message, requestId: req.requestId } });
        return;
      }
      next(err);
    }
  },
);

// GET /api/returns/:id/client-questions -> { questions }
// Which questions only the client may answer, and who has answered. Dates only, for every caller.
router.get('/:id/client-questions', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const ret = await authorizeReturn(ctx, req.params.id as string, {
      allowTaxpayerOwner: true,
      allowSpouse: true,
      roles: [...STAFF_ROLES],
      action: 'client_questions_status',
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      questions:
        ret.taxYear === TAX_YEAR_2026
          ? await clientQuestionsStatus(ret, ctx.role === 'taxpayer' ? ctx.userId : null)
          : null,
    });
  } catch (err) {
    next(err);
  }
});

const yesOrNo = z.enum(['yes', 'no']);
const clientAnswersBody = z
  .object({
    citizenOrAuthorizedToWork: yesOrNo,
    receiveFederalPublicBenefit: yesOrNo.optional(),
    eligibleForFederalPublicBenefit: yesOrNo.optional(),
    answeredByMyself: z.literal(true),
  })
  .strict();

// PUT /api/returns/:id/client-answers -> { questions }
// The filer or the linked spouse answers in their own account. No staff role can, and no answer is
// ever sent back, logged or audited.
router.put(
  '/:id/client-answers',
  audit('VITA_CLIENT_QUESTIONS_ANSWERED', 'return'),
  async (req, res, next) => {
    const refuse = (status: number, code: string, message: string) =>
      void res.status(status).json({ error: { code, message, requestId: req.requestId } });
    try {
      const ctx = authContextFromRequest(req);
      if (ctx.role !== 'taxpayer') {
        return refuse(403, 'CLIENT_ANSWERS_ONLY', 'Only the taxpayer and the spouse can answer these questions, each in their own account.');
      }
      const ret = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: true,
        allowSpouse: true,
        action: 'client_answers',
      });
      if (ret.taxYear !== TAX_YEAR_2026) {
        return refuse(422, 'QUESTIONS_NOT_ASKED', 'These questions are only on 2026 returns.');
      }
      if (refuseLockedReturn(req, res, ret.efileStatus)) return;
      const questions = await clientQuestionsStatus(ret, ctx.userId);
      if (!questions.calculated) {
        return refuse(409, 'RETURN_NOT_CALCULATED', 'Your volunteer has to finish the figures first. Come back after that.');
      }
      const role = questions.viewer!;
      const parsed = clientAnswersBody.safeParse(req.body ?? {});
      const asked = role === 'taxpayer' && questions.asksAboutRefundedCredits;
      const { answeredByMyself: _confirmed, ...answers } = parsed.success ? parsed.data : { answeredByMyself: true };
      const given = answers as ClientAnswers2026;
      // Only what is asked is accepted, so nothing extra is ever collected.
      const complete = asked
        ? given.receiveFederalPublicBenefit !== undefined &&
          (given.receiveFederalPublicBenefit === 'yes') === (given.eligibleForFederalPublicBenefit !== undefined)
        : given.receiveFederalPublicBenefit === undefined && given.eligibleForFederalPublicBenefit === undefined;
      if (!parsed.success || !complete) {
        return refuse(400, 'ANSWERS_INCOMPLETE', 'Answer every question shown on the page. Nothing was saved.');
      }
      await saveClientAnswers({ ret, role, userId: ctx.userId, answers: given });
      // The figures follow the answers, and anything signed or reviewed before them lapses.
      await calculateAndStore2026Return(ret);
      const updated = (await storage.getFederalTaxReturn(ret.id)) ?? ret;
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ questions: await clientQuestionsStatus(updated, ctx.userId) });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
