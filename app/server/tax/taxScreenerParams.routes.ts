import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../identity/auth';
import {
  getTaxScreenerParams,
  TaxScreenerAuthorityUnavailableError,
} from './taxScreenerParams.service';
import { databaseTaxScreenerAuthorityReader } from './taxScreenerAuthority.reader';
import { requireProductTenantId } from '../platform/tenantContext';

const router = Router();
export const TaxScreenerQuerySchema = z.object({
  taxYear: z.coerce.number().int().min(2020).max(2100),
  jurisdictionCode: z.string().trim().length(2).toUpperCase().optional(),
  asOf: z.coerce.date().optional(),
}).strict();

router.use(requireAuth);

router.get('/screener-params', async (req: Request, res: Response, next: NextFunction) => {
  const parsed = TaxScreenerQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(422).json({
      status: 'unavailable',
      error: { code: 'INVALID_TAX_SCREENER_REQUEST', requestId: req.requestId },
    });
  }
  try {
    const tenantId = requireProductTenantId(req.tenant?.tenantId);
    const authority = await databaseTaxScreenerAuthorityReader.read(parsed.data, tenantId);
    if (!authority) {
      return res.status(503).json({
        status: 'unavailable',
        error: {
          code: 'TAX_SCREENER_AUTHORITY_UNAVAILABLE',
          message: 'No approved effective VITA tax-screener authority is available.',
          requestId: req.requestId,
        },
      });
    }
    return res.json({
      status: 'available',
      params: getTaxScreenerParams(parsed.data, authority),
    });
  } catch (error) {
    if ((error as { code?: string })?.code === 'TENANT_CONTEXT_REQUIRED') {
      return res.status(403).json({
        status: 'unavailable',
        error: { code: 'TENANT_CONTEXT_REQUIRED', requestId: req.requestId },
      });
    }
    if (error instanceof TaxScreenerAuthorityUnavailableError) {
      return res.status(503).json({
        status: 'unavailable',
        error: { code: error.code, message: error.message, requestId: req.requestId },
      });
    }
    return next(error);
  }
});

export default router;