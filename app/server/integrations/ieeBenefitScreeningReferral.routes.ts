import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../identity/auth';
import {
  deliverBenefitScreeningReferral,
  issueBenefitScreeningReferral,
} from './ieeBenefitScreeningReferral.service';
import { requireProductTenantId } from '../platform/tenantContext';

const router = Router();

export const ReferralRequestSchema = z
  .object({
    intakeSessionId: z.string().min(1).max(128),
    jurisdictionCode: z.string().min(2).max(3).optional(),
    householdSize: z.coerce.number().int().min(1).max(50),
    children: z.coerce.number().int().min(0).max(50).optional(),
    adults: z
      .array(z.object({ age: z.coerce.number().int().min(0).max(130) }))
      // Same ceiling as householdSize. A request array has a length limit.
      .max(50)
      .optional(),
    hasElderlyMember: z.boolean().optional(),
    expiresAt: z.string().datetime().optional(),
  })
  .strict();

router.use(requireAuth);

/**
 * POST /api/integrations/iee/benefit-screening-referral
 *
 * Emits the VITA → IEE jawn.vita-iee-benefit-screening.v1 contract. The
 * server derives tenant, subject reference, consent, tax year, and income from
 * tenant-scoped records; clients cannot submit any of those values.
 */
router.post(
  '/benefit-screening-referral',
  async (req: Request, res: Response) => {
    const parsed = ReferralRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: 'INVALID_REFERRAL_INPUT',
          message: 'Invalid benefit-screening referral input',
          issues: parsed.error.issues,
          requestId: req.requestId,
        },
      });
    }

    try {
      const referral = await issueBenefitScreeningReferral({
        actor: {
          userId: req.user!.id,
          role: req.user!.role,
          tenantId: requireProductTenantId(req.tenant?.tenantId),
        },
        ...parsed.data,
      });
      return res.status(201).json({
        contractId: 'jawn.vita-iee-benefit-screening.v1',
        referral,
      });
    } catch (error) {
      const statusCode =
        typeof error === 'object' &&
        error !== null &&
        'statusCode' in error &&
        typeof error.statusCode === 'number'
          ? error.statusCode
          : 503;
      const code =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string'
          ? error.code
          : 'REFERRAL_ISSUANCE_FAILED';
      return res.status(statusCode).json({
        error: {
          code,
          message:
            statusCode >= 500
              ? 'Benefit-screening referral could not be issued safely'
              : error instanceof Error
                ? error.message
                : 'Benefit-screening referral could not be issued',
          requestId: req.requestId,
        },
      });
    }
  },
);

router.post(
  '/benefit-screening-referral/deliver',
  async (req: Request, res: Response) => {
    const parsed = ReferralRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: 'INVALID_REFERRAL_INPUT',
          message: 'Invalid benefit-screening referral input',
          issues: parsed.error.issues,
          requestId: req.requestId,
        },
      });
    }
    try {
      const referral = await issueBenefitScreeningReferral({
        actor: {
          userId: req.user!.id,
          role: req.user!.role,
          tenantId: requireProductTenantId(req.tenant?.tenantId),
        },
        ...parsed.data,
      });
      const delivery = await deliverBenefitScreeningReferral(referral);
      return res
        .status(delivery.statusCode === 201 ? 201 : 200)
        .json(delivery.body);
    } catch (error) {
      const statusCode =
        typeof error === 'object' &&
        error !== null &&
        'statusCode' in error &&
        typeof error.statusCode === 'number'
          ? error.statusCode
          : 503;
      return res.status(statusCode).json({
        error: {
          code:
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            typeof error.code === 'string'
              ? error.code
              : 'REFERRAL_DELIVERY_FAILED',
          message:
            statusCode >= 500
              ? 'Benefit-screening referral delivery failed safely'
              : error instanceof Error
                ? error.message
                : 'Referral delivery failed',
          requestId: req.requestId,
        },
      });
    }
  },
);

export default router;
