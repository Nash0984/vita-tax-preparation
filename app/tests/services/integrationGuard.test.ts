/**
 * Integration guard: outbound fetch allowlist enforcement.
 *
 * We install the guard once (it swaps global.fetch). The underlying fetch is a
 * spy captured at install time, so we can assert pass-through vs blocking, and
 * that blocks are audited.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { fakeDb } from '../utils/fakeDb';

vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const { makeDrizzleOperatorMocks } =
    await import('../utils/drizzleOperators');
  return makeDrizzleOperatorMocks(actual as any);
});
vi.mock('../../server/platform/db', () => ({
  db: fakeDb,
  pool: {},
  isDatabaseConfigured: () => true,
  getPool: () => ({}),
  closeDatabase: async () => {},
  getCurrentTenantId: () => 'agency-test-1',
  withTenantDatabaseContext: async (
    _tenantId: string,
    fn: () => Promise<unknown>,
  ) => fn(),
}));

import {
  installIntegrationGuard,
  getAllowlistForTest,
} from '../../server/platform/integrationGuard';
import { auditLogs } from '@shared/schema';
import * as Sentry from '@sentry/node';
import { startErrorReporting } from '../../server/platform/errorHandler';
import { createLogger } from '../../server/platform/logger.service';

const MEF_HOST = 'la.www4.irs.gov';
const IEE_HOST = 'iee.internal.example.gov';
const GLITCHTIP_HOST = 'glitchtip.agency.example.gov';
const underlyingFetch = vi.fn(
  async () => ({ status: 200, text: async () => 'ok' }) as any,
);

beforeAll(() => {
  // Configure allowlist + capture our spy as the "original" fetch, then install.
  // recordAudit signs each entry, so the test supplies a signing key.
  process.env.AUDIT_HMAC_KEY = 'integration-guard-test-key';
  process.env.jawn_vita_efile_diy_mef_endpoint = `https://${MEF_HOST}/mef/submit`;
  process.env.JAWN_IEE_BENEFIT_REFERRAL_URL = `https://${IEE_HOST}/api/tax-cross-enrollment/receive`;
  process.env.SENTRY_DSN = `https://public@${GLITCHTIP_HOST}/1`;
  vi.stubGlobal('fetch', underlyingFetch);
  installIntegrationGuard();
});

beforeEach(() => {
  fakeDb.reset();
  underlyingFetch.mockClear();
});

describe('integration guard allowlist', () => {
  it('includes the configured MeF and IEE hosts plus localhost', () => {
    const allow = getAllowlistForTest();
    expect(allow).toContain(MEF_HOST);
    expect(allow).toContain(IEE_HOST);
    expect(allow).toContain('localhost');
    expect(allow).toContain('127.0.0.1');
  });

  it('allows outbound fetch to the approved MeF host (passes through)', async () => {
    const resp = await fetch(`https://${MEF_HOST}/mef/submit`, {
      method: 'POST',
    });
    expect((resp as any).status).toBe(200);
    expect(underlyingFetch).toHaveBeenCalledTimes(1);
  });

  it('allows outbound fetch to the approved IEE referral host', async () => {
    const resp = await fetch(
      `https://${IEE_HOST}/api/tax-cross-enrollment/receive`,
      { method: 'POST' },
    );
    expect((resp as any).status).toBe(200);
    expect(underlyingFetch).toHaveBeenCalledTimes(1);
  });

  it('allows same-origin relative URLs', async () => {
    await fetch('/api/health');
    expect(underlyingFetch).toHaveBeenCalledTimes(1);
  });

  it('blocks outbound fetch to an unapproved host and audits it', async () => {
    await expect(fetch('https://evil.example.com/exfil')).rejects.toThrow(
      /not on the approved/i,
    );
    // Underlying fetch must NOT be called for a blocked host.
    expect(underlyingFetch).not.toHaveBeenCalled();

    // recordAudit is fire-and-forget; wait until its entry lands.
    const blocked = await vi.waitFor(() => {
      const row = fakeDb
        .rows(auditLogs)
        .find((a) => a.action === 'UNAPPROVED_INTEGRATION_BLOCKED');
      expect(row).toBeTruthy();
      return row;
    });
    expect(blocked!.outcome).toBe('denied');
    expect(blocked!.resource_id).toBe('evil.example.com');
    expect(blocked!.tenant_id).toBe('agency-test-1');
  });

  it('blocks a different unapproved host too (google)', async () => {
    await expect(fetch('https://www.google.com/')).rejects.toThrow(
      /not on the approved/i,
    );
    expect(underlyingFetch).not.toHaveBeenCalled();
  });

  it('includes the SENTRY_DSN host (self-hosted GlitchTip)', () => {
    expect(getAllowlistForTest()).toContain(GLITCHTIP_HOST);
  });

  it('allowlists Gemini only when GEMINI_API_KEY is set, and always allowlists configured RULES_JAWN_API_URL', () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevBase = process.env.GEMINI_BASE_URL;
    const prevRules = process.env.RULES_JAWN_API_URL;
    try {
      delete process.env.GEMINI_API_KEY;
      process.env.GEMINI_BASE_URL = 'https://gemini-proxy.internal.example.gov';
      process.env.RULES_JAWN_API_URL = 'https://rules-jawn.internal.example.gov';
      const withoutKey = getAllowlistForTest();
      expect(withoutKey).not.toContain('generativelanguage.googleapis.com');
      expect(withoutKey).not.toContain('gemini-proxy.internal.example.gov');
      expect(withoutKey).toContain('rules-jawn.internal.example.gov');

      process.env.GEMINI_API_KEY = 'synthetic-gemini-fixture-key';
      const withKey = getAllowlistForTest();
      expect(withKey).toContain('generativelanguage.googleapis.com');
      expect(withKey).toContain('gemini-proxy.internal.example.gov');
      expect(withKey).toContain('rules-jawn.internal.example.gov');
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevBase === undefined) delete process.env.GEMINI_BASE_URL;
      else process.env.GEMINI_BASE_URL = prevBase;
      if (prevRules === undefined) delete process.env.RULES_JAWN_API_URL;
      else process.env.RULES_JAWN_API_URL = prevRules;
    }
  });
});

describe('crash reports go through the allowlist', () => {
  it('sends to the allowlisted GlitchTip host', async () => {
    try {
      expect(startErrorReporting(process.env)).toBe(true);
      Sentry.captureException(new Error('boom'));
      await Sentry.flush(2000);
    } finally {
      await Sentry.close();
    }
    const hosts = underlyingFetch.mock.calls.map(
      ([url]) => new URL(String(url)).hostname,
    );
    expect(hosts.length).toBeGreaterThan(0);
    expect(new Set(hosts)).toEqual(new Set([GLITCHTIP_HOST]));
  });

  it('blocks a crash report to a host not on the allowlist', async () => {
    const guardLog = createLogger('integrationGuard');
    vi.mocked(guardLog.error).mockClear();
    try {
      expect(
        startErrorReporting({
          SENTRY_DSN: 'https://public@o1.ingest.sentry.io/1',
        }),
      ).toBe(true);
      Sentry.captureException(new Error('boom'));
      await Sentry.flush(2000);
    } finally {
      await Sentry.close();
    }
    expect(underlyingFetch).not.toHaveBeenCalled();
    expect(guardLog.error).toHaveBeenCalledWith(
      'Blocked unapproved outbound integration',
      { host: 'o1.ingest.sentry.io' },
    );
  });
});
