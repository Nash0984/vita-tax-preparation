/**
 * Outbound-integration allowlist.
 *
 * Wraps the global `fetch` at startup so any outbound HTTP request to a host NOT
 * in the explicit allowlist is blocked (throws) and audit-logged as
 * UNAPPROVED_INTEGRATION_BLOCKED.
 *
 * Allowlist: configured MeF and IEE referral endpoint hosts, the agency's
 * self-hosted GlitchTip crash-report host (SENTRY_DSN), plus localhost.
 */

import { recordAudit } from '../compliance/audit';
import { getCurrentTenantId, withTenantDatabaseContext } from './db';
import { createLogger } from '../platform/logger.service';

const log = createLogger('integrationGuard');

let installed = false;

function buildAllowlist(): Set<string> {
  const hosts = new Set<string>(['localhost', '127.0.0.1', '::1', '0.0.0.0']);
  const configuredEndpoints = [
    [
      'jawn_vita_efile_diy_mef_endpoint',
      process.env.jawn_vita_efile_diy_mef_endpoint,
    ],
    [
      'JAWN_IEE_BENEFIT_REFERRAL_URL',
      process.env.JAWN_IEE_BENEFIT_REFERRAL_URL,
    ],
    [
      'JAWN_API_RULES_CONTRACT_URL',
      process.env.JAWN_API_RULES_CONTRACT_URL,
    ],
    [
      'RULES_JAWN_API_URL',
      process.env.RULES_JAWN_API_URL,
    ],
    [
      'VITA_NOTIFICATION_WEBHOOK_URL',
      process.env.VITA_NOTIFICATION_WEBHOOK_URL,
    ],
    ['SENTRY_DSN', process.env.SENTRY_DSN],
  ] as const;
  for (const [name, endpoint] of configuredEndpoints) {
    if (!endpoint) continue;
    try {
      hosts.add(new URL(endpoint).hostname.toLowerCase());
    } catch {
      log.warn(`${name} is not a valid URL; not added to allowlist`);
    }
  }
  if (process.env.GEMINI_API_KEY?.trim()) {
    hosts.add('generativelanguage.googleapis.com');
    const geminiBaseUrl = process.env.GEMINI_BASE_URL?.trim();
    if (geminiBaseUrl) {
      try {
        hosts.add(new URL(geminiBaseUrl).hostname.toLowerCase());
      } catch {
        log.warn('GEMINI_BASE_URL is not a valid URL; not added to allowlist');
      }
    }
  }
  return hosts;
}

function extractHost(input: unknown): string | null {
  try {
    if (typeof input === 'string') return new URL(input).hostname.toLowerCase();
    if (input instanceof URL) return input.hostname.toLowerCase();
    if (input && typeof input === 'object' && 'url' in input) {
      const url = (input as { url: string }).url;
      return new URL(url).hostname.toLowerCase();
    }
  } catch {
    return null;
  }
  return null;
}

export function installIntegrationGuard(): void {
  if (installed) return;
  installed = true;

  const allowlist = buildAllowlist();
  const originalFetch = globalThis.fetch;

  if (typeof originalFetch !== 'function') {
    log.warn(
      'global fetch is not available; integration guard installed for future fetch',
    );
  }

  const guarded: typeof fetch = async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    const host = extractHost(input);
    const safeInit = init?.redirect ? init : { ...init, redirect: 'manual' as const };

    // Relative URLs (no host) are same-origin — allowed.
    if (host === null) {
      if (typeof input === 'string' && !/^https?:\/\//i.test(input)) {
        return originalFetch(input as never, safeInit);
      }
    }

    if (host && allowlist.has(host)) {
      return originalFetch(input as never, safeInit);
    }

    // Blocked
    // The audit log is kept per agency; the blocked call is recorded against the
    // agency whose request made it in an isolated transaction so it survives any
    // caller rollback without racing the request connection.
    const tenantId = getCurrentTenantId();
    const auditPayload = {
      tenantId,
      action: 'UNAPPROVED_INTEGRATION_BLOCKED',
      resourceType: 'outbound_http',
      resourceId: host,
      outcome: 'denied' as const,
      details: { host, allowlist: Array.from(allowlist) },
    };
    const persistBlockedAudit = tenantId
      ? withTenantDatabaseContext(
          tenantId,
          () => recordAudit({ ...auditPayload, useExistingTransaction: true }),
          { isolated: true },
        )
      : recordAudit(auditPayload);
    void persistBlockedAudit.catch((err) => {
      log.error('Failed to persist blocked-integration audit', {
        host,
        error: err instanceof Error ? err.message : String(err),
      });
    });
    log.error('Blocked unapproved outbound integration', { host });
    throw new Error(
      `Outbound HTTP to "${host ?? 'unknown host'}" is not on the approved integration allowlist`,
    );
  };

  globalThis.fetch = guarded;
}

export function getAllowlistForTest(): string[] {
  return Array.from(buildAllowlist());
}
