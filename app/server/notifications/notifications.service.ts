/**
 * Tenant-isolated client notifications outbox.
 *
 * Only closed template keys are allowed — never free-text taxpayer names, SSNs,
 * or dollar figures — so neither the DB row nor any outbound webhook carries
 * FTI/PII.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import {
  vitaClientNotifications,
  type VitaClientNotification,
} from '@shared/schema';
import { db } from '../platform/db';
import { recordAudit } from '../compliance/audit';
import { createLogger } from '../platform/logger.service';
import { resolveTenantSeasonEnd } from '../compliance/seasonalRetention';

const log = createLogger('notifications');

export const NOTIFICATION_TEMPLATE_KEYS = [
  'intake_received',
  'documents_requested',
  'ready_for_review',
  'ready_to_sign',
  'return_queued',
  'return_accepted',
  'return_rejected_action_needed',
  'benefits_referral_ready',
] as const;

export type NotificationTemplateKey = (typeof NOTIFICATION_TEMPLATE_KEYS)[number];
export type NotificationChannel = 'in_app' | 'email_webhook' | 'sms_webhook';
export type NotificationLocale = 'en' | 'es';
export type NotificationDeliveryStatus =
  | 'recorded'
  | 'delivered'
  | 'skipped_unconfigured'
  | 'failed';

const TEMPLATES: Readonly<
  Record<NotificationTemplateKey, Record<NotificationLocale, { title: string; body: string }>>
> = {
  intake_received: {
    en: {
      title: 'Intake received',
      body: 'We received your intake answers. Open My taxes to see next steps.',
    },
    es: {
      title: 'Solicitud recibida',
      body: 'Recibimos sus respuestas. Abra Mis impuestos para ver los próximos pasos.',
    },
  },
  documents_requested: {
    en: {
      title: 'Documents needed',
      body: 'Your preparer needs more tax documents. Open Documents to upload them.',
    },
    es: {
      title: 'Faltan documentos',
      body: 'Su preparador necesita más documentos. Abra Documentos para subirlos.',
    },
  },
  ready_for_review: {
    en: {
      title: 'Ready for quality review',
      body: 'Your return draft is ready for a second volunteer to check.',
    },
    es: {
      title: 'Listo para revisión de calidad',
      body: 'Su borrador está listo para que un segundo voluntario lo revise.',
    },
  },
  ready_to_sign: {
    en: {
      title: 'Ready to sign',
      body: 'Your tax return is ready for you to review and sign.',
    },
    es: {
      title: 'Listo para firmar',
      body: 'Su declaración está lista para que usted la revise y firme.',
    },
  },
  return_queued: {
    en: {
      title: 'Return queued',
      body: 'Your signed return is queued. This app cannot send returns to the IRS yet.',
    },
    es: {
      title: 'Declaración en cola',
      body: 'Su declaración firmada está en cola. Esta aplicación aún no envía al IRS.',
    },
  },
  return_accepted: {
    en: {
      title: 'Return accepted',
      body: 'The IRS accepted your tax return. Keep your copy for your records.',
    },
    es: {
      title: 'Declaración aceptada',
      body: 'El IRS aceptó su declaración. Guarde su copia para sus registros.',
    },
  },
  return_rejected_action_needed: {
    en: {
      title: 'Action needed on your return',
      body: 'The IRS could not accept your return yet. Open My taxes to see next steps.',
    },
    es: {
      title: 'Acción necesaria en su declaración',
      body: 'El IRS aún no aceptó su declaración. Abra Mis impuestos para ver los pasos.',
    },
  },
  benefits_referral_ready: {
    en: {
      title: 'Benefits check ready',
      body: 'Your household benefits check is ready. Open My taxes to view it.',
    },
    es: {
      title: 'Revisión de beneficios lista',
      body: 'Su revisión de beneficios está lista. Abra Mis impuestos para verla.',
    },
  },
};

export function renderNotificationTemplate(
  templateKey: NotificationTemplateKey,
  locale: NotificationLocale,
): { title: string; body: string } {
  return TEMPLATES[templateKey][locale] ?? TEMPLATES[templateKey].en;
}

export interface RenderedClientNotification {
  id: string;
  intakeSessionId: string | null;
  returnId: string | null;
  templateKey: NotificationTemplateKey;
  channel: NotificationChannel;
  locale: NotificationLocale;
  deliveryStatus: NotificationDeliveryStatus;
  title: string;
  body: string;
  readAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export function formatClientNotification(
  row: VitaClientNotification,
  overrideLocale?: NotificationLocale,
): RenderedClientNotification {
  const templateKey = NOTIFICATION_TEMPLATE_KEYS.includes(
    row.templateKey as NotificationTemplateKey,
  )
    ? (row.templateKey as NotificationTemplateKey)
    : 'intake_received';
  const storedLocale: NotificationLocale = row.locale === 'es' ? 'es' : 'en';
  const rendered = renderNotificationTemplate(
    templateKey,
    overrideLocale ?? storedLocale,
  );
  return {
    id: row.id,
    intakeSessionId: row.intakeSessionId ?? null,
    returnId: row.returnId ?? null,
    templateKey,
    channel: row.channel as NotificationChannel,
    locale: storedLocale,
    deliveryStatus: row.deliveryStatus as NotificationDeliveryStatus,
    title: rendered.title,
    body: rendered.body,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createClientNotification(input: {
  tenantId: string;
  recipientUserId: string;
  createdByUserId: string;
  intakeSessionId?: string | null;
  returnId?: string | null;
  templateKey: NotificationTemplateKey;
  channel: NotificationChannel;
  locale: NotificationLocale;
  fetchImpl?: typeof fetch;
}): Promise<RenderedClientNotification> {
  const id = `notif_${randomUUID()}`;
  const retainUntil = await resolveTenantSeasonEnd(new Date());

  const [inserted] = await db
    .insert(vitaClientNotifications)
    .values({
      id,
      tenantId: input.tenantId,
      recipientUserId: input.recipientUserId,
      intakeSessionId: input.intakeSessionId ?? null,
      returnId: input.returnId ?? null,
      templateKey: input.templateKey,
      channel: input.channel,
      locale: input.locale,
      deliveryStatus: 'recorded',
      createdByUserId: input.createdByUserId,
      retainUntil,
    })
    .returning();

  let finalRow = inserted;

  if (input.channel !== 'in_app') {
    const webhookUrl = process.env.VITA_NOTIFICATION_WEBHOOK_URL?.trim();
    let nextStatus: NotificationDeliveryStatus = 'skipped_unconfigured';
    let deliveredAt: Date | null = null;
    if (webhookUrl) {
      let validHttps = false;
      try {
        validHttps = new URL(webhookUrl).protocol === 'https:';
      } catch {
        validHttps = false;
      }
      if (!validHttps) {
        nextStatus = 'failed';
      } else {
        try {
          const sender = input.fetchImpl ?? globalThis.fetch;
          const resp = await sender(webhookUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            redirect: 'manual',
            signal: AbortSignal.timeout(8_000),
            body: JSON.stringify({
              notificationId: id,
              tenantId: input.tenantId,
              templateKey: input.templateKey,
              channel: input.channel,
              locale: input.locale,
            }),
          });
          if (resp.ok) {
            nextStatus = 'delivered';
            deliveredAt = new Date();
          } else {
            nextStatus = 'failed';
          }
        } catch (err) {
          log.warn('Notification webhook delivery failed', {
            notificationId: id,
            error: err instanceof Error ? err.message : String(err),
          });
          nextStatus = 'failed';
        }
      }
    }
    const [updated] = await db
      .update(vitaClientNotifications)
      .set({ deliveryStatus: nextStatus, deliveredAt })
      .where(
        and(
          eq(vitaClientNotifications.id, id),
          eq(vitaClientNotifications.tenantId, input.tenantId),
        ),
      )
      .returning();
    if (updated) finalRow = updated;
  }

  void recordAudit({
    tenantId: input.tenantId,
    userId: input.createdByUserId,
    action: 'VITA_CLIENT_NOTIFICATION_CREATED',
    resourceType: 'notification',
    resourceId: id,
    outcome: 'success',
    details: {
      templateKey: input.templateKey,
      channel: input.channel,
      locale: input.locale,
      deliveryStatus: finalRow.deliveryStatus,
    },
  });

  return formatClientNotification(finalRow);
}

export async function listClientNotificationsForUser(
  tenantId: string,
  recipientUserId: string,
  overrideLocale?: NotificationLocale,
): Promise<RenderedClientNotification[]> {
  const rows = await db
    .select()
    .from(vitaClientNotifications)
    .where(
      and(
        eq(vitaClientNotifications.tenantId, tenantId),
        eq(vitaClientNotifications.recipientUserId, recipientUserId),
      ),
    )
    .orderBy(desc(vitaClientNotifications.createdAt))
    .limit(50);
  return rows.map((row) => formatClientNotification(row, overrideLocale));
}

export async function markClientNotificationRead(
  tenantId: string,
  recipientUserId: string,
  notificationId: string,
): Promise<RenderedClientNotification | null> {
  const [updated] = await db
    .update(vitaClientNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(vitaClientNotifications.id, notificationId),
        eq(vitaClientNotifications.tenantId, tenantId),
        eq(vitaClientNotifications.recipientUserId, recipientUserId),
      ),
    )
    .returning();
  return updated ? formatClientNotification(updated) : null;
}
