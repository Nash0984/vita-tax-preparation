/**
 * Client notifications router, mounted at /api/notifications behind requireAuth.
 *
 *   GET  /          signed-in user: list their own notifications
 *   POST /          staff: send a closed-template status update for an intake
 *   POST /:id/read  recipient: mark their notification as read
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { audit } from '../compliance/audit';
import { requireProductTenantId } from '../platform/tenantContext';
import {
  IntakeAuthorizationError,
  authorizeIntakeSession,
  intakeAuthContextFromRequest,
} from '../intake/intakeAccess';
import {
  NOTIFICATION_TEMPLATE_KEYS,
  createClientNotification,
  listClientNotificationsForUser,
  markClientNotificationRead,
  type NotificationLocale,
} from './notifications.service';

const STAFF = [
  'vita_preparer',
  'vita_quality_reviewer',
  'vita_site_coordinator',
  'admin',
] as const;

const createNotificationBody = z
  .object({
    intakeSessionId: z.string().trim().min(1).max(128),
    returnId: z.string().trim().min(1).max(128).optional(),
    templateKey: z.enum(NOTIFICATION_TEMPLATE_KEYS),
    channel: z.enum(['in_app', 'email_webhook', 'sms_webhook']).default('in_app'),
    locale: z.enum(['en', 'es']).default('en'),
  })
  .strict();

export function createNotificationsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tenantId = requireProductTenantId(req.tenant?.tenantId);
      const rawLocale = req.query.locale;
      const overrideLocale: NotificationLocale | undefined =
        rawLocale === 'en' || rawLocale === 'es' ? rawLocale : undefined;
      const notifications = await listClientNotificationsForUser(
        tenantId,
        req.user!.id,
        overrideLocale,
      );
      res.json({ notifications });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/',
    requireRole(...STAFF),
    audit('VITA_CLIENT_NOTIFICATION_SEND', 'notification'),
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = createNotificationBody.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Choose a valid template, channel, and language.',
            fields: parsed.error.issues.map((i) => ({
              field: i.path.join('.'),
              message: i.message,
            })),
          },
        });
        return;
      }
      try {
        const ctx = intakeAuthContextFromRequest(req);
        const session = await authorizeIntakeSession(
          ctx,
          parsed.data.intakeSessionId,
          { action: 'notification_send' },
        );
        if (!session.taxpayerUserId) {
          res.status(422).json({
            error: {
              code: 'RECIPIENT_ACCOUNT_MISSING',
              message: 'This intake is not linked to a taxpayer account yet.',
            },
          });
          return;
        }
        const notification = await createClientNotification({
          tenantId: ctx.tenantId,
          recipientUserId: session.taxpayerUserId,
          createdByUserId: ctx.userId,
          intakeSessionId: session.id,
          returnId: parsed.data.returnId ?? null,
          templateKey: parsed.data.templateKey,
          channel: parsed.data.channel,
          locale: parsed.data.locale,
        });
        res.status(201).json({ notification });
      } catch (error) {
        if (error instanceof IntakeAuthorizationError) {
          res.status(error.status).json({
            error: { code: error.code, message: error.message },
          });
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/:id/read',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const tenantId = requireProductTenantId(req.tenant?.tenantId);
        const updated = await markClientNotificationRead(
          tenantId,
          req.user!.id,
          String(req.params.id),
        );
        if (!updated) {
          res.status(404).json({
            error: { code: 'NOT_FOUND', message: 'Notification not found' },
          });
          return;
        }
        res.json({ notification: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export default createNotificationsRouter();
