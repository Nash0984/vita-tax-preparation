import type { Request, Response } from 'express';

export const VITA_PRODUCT_ID = 'jawn_vita_efile_diy' as const;

/**
 * The product audience is bound when the local login session is issued, not
 * read from request headers. Protected route guards use this check so an
 * identity from another JAWN product cannot be reused as VITA authority.
 */
export function hasVitaProductBinding(
  user: { productId?: string } | null | undefined,
): boolean {
  return user?.productId === VITA_PRODUCT_ID;
}

export function rejectWrongProductBinding(
  req: Request,
  res: Response,
): boolean {
  if (!req.user || hasVitaProductBinding(req.user)) return false;
  res.status(403).json({
    error: {
      code: 'WRONG_PRODUCT_CONTEXT',
      message: 'This identity is not bound to jawn_vita_efile_diy.',
    },
  });
  return true;
}