/**
 * Request handlers for the password policy routes. They take the policy
 * service as an argument so tests can run them without a database.
 *
 * Error bodies use the product shape { error: { code, message } }.
 */
import type {Request, Response} from 'express';
import {
  PasswordPolicyError,
  type createPasswordPolicyService,
} from './passwordPolicy.service';

type PolicyService = Pick<
  ReturnType<typeof createPasswordPolicyService>,
  'getPasswordPolicy' | 'isPlatformOwner' | 'setPasswordMinimumLength'
>;

const NOT_OWNER_MESSAGE =
  'Only the platform owner can change the minimum password length';

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_SERVICE_UNAVAILABLE = 503;

const STATUS_BY_CODE: Record<PasswordPolicyError['code'], number> = {
  INVALID_VALUE: HTTP_BAD_REQUEST,
  NOT_PLATFORM_OWNER: HTTP_FORBIDDEN,
  AUDIT_FAILED: HTTP_SERVICE_UNAVAILABLE,
};

export function createPasswordPolicyHandlers(service: PolicyService) {
  /** GET: public rule numbers for form hints. */
  async function getPolicy(_req: Request, res: Response): Promise<void> {
    res.set('Cache-Control', 'no-store');
    res.json(await service.getPasswordPolicy());
  }

  /** GET for a signed-in admin: the same numbers plus whether this admin may edit. */
  async function getManagedPolicy(req: Request, res: Response): Promise<void> {
    const policy = await service.getPasswordPolicy();
    const canEdit = req.user?.id
      ? await service.isPlatformOwner(String(req.user.id))
      : false;
    res.set('Cache-Control', 'no-store');
    res.json({...policy, canEdit});
  }

  /** PUT: platform owner only. The service checks the owner again. */
  async function putMinimumLength(req: Request, res: Response): Promise<void> {
    const actorUserId = req.user?.id ? String(req.user.id) : '';
    const actorTenantId = req.user?.tenantId ? String(req.user.tenantId) : '';
    if (
      !actorUserId ||
      !actorTenantId ||
      !(await service.isPlatformOwner(actorUserId))
    ) {
      res.status(HTTP_FORBIDDEN).json({
        error: {code: 'NOT_PLATFORM_OWNER', message: NOT_OWNER_MESSAGE},
      });
      return;
    }
    try {
      const result = await service.setPasswordMinimumLength({
        value: (req.body as {minimumLength?: unknown} | undefined)
          ?.minimumLength,
        actor: {
          userId: actorUserId,
          tenantId: actorTenantId,
          username: req.user?.username ?? null,
        },
      });
      res.set('Cache-Control', 'no-store');
      res.json({...(await service.getPasswordPolicy()), ...result});
    } catch (error) {
      if (error instanceof PasswordPolicyError) {
        res.status(STATUS_BY_CODE[error.code]).json({
          error: {code: error.code, message: error.message},
        });
        return;
      }
      throw error;
    }
  }

  return {getPolicy, getManagedPolicy, putMinimumLength};
}
