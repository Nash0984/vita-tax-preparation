/**
 * VITA SLA Breach Tracking Service
 *
 * Monitors VITA sessions for SLA compliance (6 business day response window).
 * Matches GetYourRefund's automated client notification system.
 *
 * Integrates with:
 * - JAWN's WebSocket real-time updates
 * - JAWN's monitoring infrastructure (unified metrics service)
 * - Email notification system
 */

import { db } from '../platform/db';
import { vitaIntakeSessions } from '@shared/schema';
import { and, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { logger } from '../platform/logger.service';

// SLA configuration (matches GetYourRefund's 6 business day window)
const SLA_BUSINESS_DAYS = 6;
const CRITICAL_WARNING_DAYS = 4; // Alert when 4 days without response

export interface SlaStatus {
  sessionId: string;
  status: 'compliant' | 'critical' | 'breached';
  daysSinceOutgoingCommunication: number;
  slaBreachAt: Date | null;
  isSlaCritical: boolean;
  lastOutgoingCommunicationAt: Date | null;
  lastIncomingCommunicationAt: Date | null;
  clientName: string;
  workflowState: string;
  assignedVolunteerId: string | null;
}

export interface SlaBreachSummary {
  totalSessions: number;
  compliantCount: number;
  criticalCount: number;
  breachedCount: number;
  criticalSessions: SlaStatus[];
  breachedSessions: SlaStatus[];
}

/**
 * Calculate business days between two dates (excluding weekends)
 */
function calculateBusinessDays(startDate: Date, endDate: Date): number {
  let count = 0;
  const current = new Date(startDate);

  while (current < endDate) {
    const dayOfWeek = current.getDay();
    // Skip weekends (0 = Sunday, 6 = Saturday)
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      count++;
    }
    current.setDate(current.getDate() + 1);
  }

  return count;
}

/**
 * Check SLA status for a single session
 */
export function checkSessionSlaStatus(session: {
  id: string;
  lastOutgoingCommunicationAt: Date | null;
  lastIncomingCommunicationAt: Date | null;
  slaBreachAt: Date | null;
  isSlaCritical: boolean | null;
  primaryFirstName: string | null;
  primaryLastName: string | null;
  workflowState: string | null;
  assignedVolunteerId: string | null;
}): SlaStatus {
  const now = new Date();
  const lastOutgoing = session.lastOutgoingCommunicationAt;
  const lastIncoming = session.lastIncomingCommunicationAt;

  let status: 'compliant' | 'critical' | 'breached' = 'compliant';
  let daysSinceOutgoing = 0;

  if (lastOutgoing) {
    daysSinceOutgoing = calculateBusinessDays(lastOutgoing, now);

    // Check if client has responded since our last outgoing communication
    const clientResponded = lastIncoming && lastIncoming > lastOutgoing;

    if (!clientResponded) {
      if (daysSinceOutgoing >= SLA_BUSINESS_DAYS) {
        status = 'breached';
      } else if (daysSinceOutgoing >= CRITICAL_WARNING_DAYS) {
        status = 'critical';
      }
    }
  }

  return {
    sessionId: session.id,
    status,
    daysSinceOutgoingCommunication: daysSinceOutgoing,
    slaBreachAt: session.slaBreachAt,
    isSlaCritical: status === 'critical',
    lastOutgoingCommunicationAt: lastOutgoing,
    lastIncomingCommunicationAt: lastIncoming,
    clientName:
      `${session.primaryFirstName || ''} ${session.primaryLastName || ''}`.trim() ||
      'Unknown',
    workflowState: session.workflowState || 'intake_before_consent',
    assignedVolunteerId: session.assignedVolunteerId,
  };
}

/**
 * Scan all active sessions for SLA breaches
 */
export async function scanForSlaBreaches(): Promise<SlaBreachSummary> {
  logger.info('Starting SLA breach scan');

  // Get all sessions that have had outgoing communication but no response
  // and are not in a terminal state - import from workflow state machine for single source of truth
  const { TERMINAL_STATES } = await import('./vitaWorkflowStateMachine');
  const terminalStates = TERMINAL_STATES;

  const sessions = await db
    .select({
      id: vitaIntakeSessions.id,
      lastOutgoingCommunicationAt:
        vitaIntakeSessions.lastOutgoingCommunicationAt,
      lastIncomingCommunicationAt:
        vitaIntakeSessions.lastIncomingCommunicationAt,
      slaBreachAt: vitaIntakeSessions.slaBreachAt,
      isSlaCritical: vitaIntakeSessions.isSlaCritical,
      primaryFirstName: vitaIntakeSessions.primaryFirstName,
      primaryLastName: vitaIntakeSessions.primaryLastName,
      workflowState: vitaIntakeSessions.workflowState,
      assignedVolunteerId: vitaIntakeSessions.assignedVolunteerId,
    })
    .from(vitaIntakeSessions)
    .where(
      and(
        isNotNull(vitaIntakeSessions.lastOutgoingCommunicationAt),
        // Not in terminal state
        sql`${vitaIntakeSessions.workflowState} NOT IN (${sql.join(
          terminalStates.map((s) => sql`${s}`),
          sql`,`,
        )})`,
      ),
    );

  const results: SlaStatus[] = sessions.map((session) =>
    checkSessionSlaStatus(session),
  );

  const compliantCount = results.filter((r) => r.status === 'compliant').length;
  const criticalCount = results.filter((r) => r.status === 'critical').length;
  const breachedCount = results.filter((r) => r.status === 'breached').length;

  const summary: SlaBreachSummary = {
    totalSessions: sessions.length,
    compliantCount,
    criticalCount,
    breachedCount,
    criticalSessions: results.filter((r) => r.status === 'critical'),
    breachedSessions: results.filter((r) => r.status === 'breached'),
  };

  logger.info('SLA breach scan complete', {
    totalSessions: summary.totalSessions,
    compliant: compliantCount,
    critical: criticalCount,
    breached: breachedCount,
  });

  return summary;
}

/**
 * Update SLA breach status for sessions
 */
export async function updateSlaBreachStatus(): Promise<{
  updated: number;
  newlyBreached: string[];
  newlyCritical: string[];
}> {
  const summary = await scanForSlaBreaches();

  const newlyBreached: string[] = [];
  const newlyCritical: string[] = [];
  let updated = 0;

  // Update breached sessions
  for (const session of summary.breachedSessions) {
    // Only set slaBreachAt if not already set
    if (!session.slaBreachAt) {
      await db
        .update(vitaIntakeSessions)
        .set({
          slaBreachAt: new Date(),
          isSlaCritical: true,
          updatedAt: new Date(),
        })
        .where(eq(vitaIntakeSessions.id, session.sessionId));

      newlyBreached.push(session.sessionId);
      updated++;

      logger.warn('SLA breach detected', {
        sessionId: session.sessionId,
        clientName: session.clientName,
        daysSinceOutgoing: session.daysSinceOutgoingCommunication,
      });
    }
  }

  // Update critical sessions
  for (const session of summary.criticalSessions) {
    if (!session.isSlaCritical) {
      await db
        .update(vitaIntakeSessions)
        .set({
          isSlaCritical: true,
          updatedAt: new Date(),
        })
        .where(eq(vitaIntakeSessions.id, session.sessionId));

      newlyCritical.push(session.sessionId);
      updated++;

      logger.warn('SLA critical warning', {
        sessionId: session.sessionId,
        clientName: session.clientName,
        daysSinceOutgoing: session.daysSinceOutgoingCommunication,
      });
    }
  }

  return {
    updated,
    newlyBreached,
    newlyCritical,
  };
}

/**
 * Get SLA breach metrics for dashboard/monitoring
 */
export async function getSlaMetrics(): Promise<{
  totalActive: number;
  compliant: number;
  criticalWarning: number;
  breached: number;
  complianceRate: number;
  avgResponseTime: number;
}> {
  const summary = await scanForSlaBreaches();

  const complianceRate =
    summary.totalSessions > 0
      ? (summary.compliantCount / summary.totalSessions) * 100
      : 100;

  // Calculate average response time for compliant sessions
  const avgResponseTime = 0; // Would need to calculate from historical data

  return {
    totalActive: summary.totalSessions,
    compliant: summary.compliantCount,
    criticalWarning: summary.criticalCount,
    breached: summary.breachedCount,
    complianceRate: Math.round(complianceRate * 10) / 10,
    avgResponseTime,
  };
}

/**
 * Get sessions approaching or past SLA breach for volunteer dashboard
 */
export async function getSessionsNeedingAttention(
  volunteerId?: string,
): Promise<{
  critical: SlaStatus[];
  breached: SlaStatus[];
}> {
  const summary = await scanForSlaBreaches();

  let critical = summary.criticalSessions;
  let breached = summary.breachedSessions;

  // Filter by volunteer if specified
  if (volunteerId) {
    critical = critical.filter((s) => s.assignedVolunteerId === volunteerId);
    breached = breached.filter((s) => s.assignedVolunteerId === volunteerId);
  }

  return { critical, breached };
}

/**
 * Reset SLA tracking when client responds
 */
export async function recordClientResponse(sessionId: string): Promise<void> {
  await db
    .update(vitaIntakeSessions)
    .set({
      lastIncomingCommunicationAt: new Date(),
      isSlaCritical: false,
      slaBreachAt: null, // Clear breach status on client response
      updatedAt: new Date(),
    })
    .where(eq(vitaIntakeSessions.id, sessionId));

  logger.info('Client response recorded, SLA reset', { sessionId });
}

/**
 * Record outgoing communication (email, message, etc.)
 */
export async function recordOutgoingCommunication(
  sessionId: string,
): Promise<void> {
  await db
    .update(vitaIntakeSessions)
    .set({
      lastOutgoingCommunicationAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(vitaIntakeSessions.id, sessionId));

  logger.info('Outgoing communication recorded', { sessionId });
}

export const vitaSlaBreachTracker = {
  checkSessionSlaStatus,
  scanForSlaBreaches,
  updateSlaBreachStatus,
  getSlaMetrics,
  getSessionsNeedingAttention,
  recordClientResponse,
  recordOutgoingCommunication,
};

export default vitaSlaBreachTracker;
