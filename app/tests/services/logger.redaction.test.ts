/**
 * FTI redaction unit tests for the logger service and for crash reports sent
 * to the agency's self-hosted GlitchTip, which reuse the same `redact`. No
 * mocks of app code: exercises the real `redact`, captured stdout/stderr from
 * `createLogger`, the real `scrubErrorEvent`, and the real Sentry Node SDK
 * pipeline. Only the network (`globalThis.fetch`) is stubbed, so the test
 * reads the exact bytes that would leave the process.
 */

import * as Sentry from '@sentry/node';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { redact, createLogger } from '../../server/platform/logger.service';
import {
  errorHandler,
  scrubErrorEvent,
  startErrorReporting,
} from '../../server/platform/errorHandler';

afterEach(() => {
  vi.restoreAllMocks();
});

// Sample figures for fields the logger must redact or keep.
const SAMPLE_WAGES = 45000;
const SAMPLE_AGI = 42000;
const SAMPLE_TAX_YEAR = 2024;

/** Shape `redact` returns for the nested sample below. */
interface RedactedNested {
  readonly taxpayer: { readonly firstName: unknown; readonly ssn: unknown };
  readonly dependents: ReadonlyArray<{ readonly ssn?: unknown; readonly note?: unknown }>;
  readonly meta: { readonly deep: { readonly deeper: { readonly address: unknown } } };
}

/** Captures what the logger writes to stdout. */
function captureStdout(): string[] {
  const writes: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(
    (chunk: string | Uint8Array): boolean => {
      writes.push(String(chunk));
      return true;
    },
  );
  return writes;
}

describe('redact()', () => {
  it('masks SSN-like strings (dashed and undashed) anywhere in a value', () => {
    expect(redact('my ssn is 123-45-6789 ok')).toBe(
      'my ssn is [REDACTED-SSN] ok',
    );
    expect(redact('987654321')).toBe('[REDACTED-SSN]');
    // A value under a non-sensitive key is still SSN-scanned.
    const out = redact({ note: 'call 123-45-6789 today' }) as Record<
      string,
      unknown
    >;
    expect(out.note).toBe('call [REDACTED-SSN] today');
  });

  it('removes bound values from drizzle failed-query messages and stacks', () => {
    // drizzle-orm 0.45 DrizzleQueryError: `Failed query: ${query}\nparams: ${params}`.
    const message =
      'Failed query: insert into "users" ("name", "street") values ($1, $2)\n' +
      'params: Jordan Sample,12 Main St\nApt 4';
    expect(redact(message)).toBe(
      'Failed query: insert into "users" ("name", "street") values ($1, $2)\n' +
        'params: [REDACTED]',
    );
    const error = new Error(message);
    const out = redact({ error }) as {
      error: { message: string; stack: string };
    };
    expect(out.error.message).not.toContain('Jordan');
    expect(out.error.stack).not.toContain('Jordan');
    expect(out.error.stack).not.toContain('Main St');
    // Without drizzle's query field the stack is cut at the params marker,
    // frames included.
    expect(out.error.stack.endsWith('params: [REDACTED]')).toBe(true);
  });

  // Builds the error drizzle-orm 0.45 throws (drizzle-orm/errors.js), with the
  // SQL text in `query` and the bound values in `params`.
  function failedQuery(params: unknown[]): Error {
    const error = new Error(
      `Failed query: insert into "users" ("name", "street") values ($1, $2)\nparams: ${params.join(',')}`,
    ) as Error & { query: string; params: unknown[] };
    error.query = 'insert into "users" ("name", "street") values ($1, $2)';
    error.params = params;
    return error;
  }

  it('keeps later bound values out of the log when one holds a stack-frame line', () => {
    const error = failedQuery([
      'Jordan Sample\n    at x (fake.ts:1:1)',
      '12 Main St',
    ]);
    const out = redact({ error }) as {
      error: { message: string; stack: string };
    };
    for (const field of [out.error.message, out.error.stack]) {
      expect(field).not.toContain('Jordan');
      expect(field).not.toContain('Main St');
      expect(field).not.toContain('fake.ts');
    }
    expect(out.error.message).toBe(
      'Failed query: insert into "users" ("name", "street") values ($1, $2)\nparams: [REDACTED]',
    );
    // The real stack frames after the header are kept.
    expect(out.error.stack).toMatch(/params: \[REDACTED\]\n {4}at /);
    expect(out.error.stack).toContain('logger.redaction.test.ts');

    // The same text passed as a plain string is cut at the params marker.
    const text = redact(error.stack) as string;
    expect(text).not.toContain('Jordan');
    expect(text).not.toContain('Main St');
    expect(text).not.toContain('fake.ts');
  });

  it('keeps later bound values out of the log when one holds the params marker', () => {
    const error = failedQuery(['Jordan\nparams: x', '12 Main St']);
    const out = redact({ error }) as {
      error: { message: string; stack: string };
    };
    for (const field of [out.error.message, out.error.stack]) {
      expect(field).not.toContain('Jordan');
      expect(field).not.toContain('Main St');
      expect(field.split('params:')).toHaveLength(2);
    }
    const text = redact(error.message) as string;
    expect(text).not.toContain('Main St');
    expect(text.endsWith('params: [REDACTED]')).toBe(true);
  });

  it('keeps bound values out of the request error log line', () => {
    const lines: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: any) => {
      lines.push(String(chunk));
      return true;
    });
    const res = {
      headersSent: false,
      status() {
        return this;
      },
      json() {
        return this;
      },
    };
    errorHandler(
      failedQuery(['Jordan Sample\n    at x (fake.ts:1:1)', '12 Main St']),
      { requestId: 'request-1', method: 'POST', path: '/api/test' } as any,
      res as any,
      () => {},
    );
    const line = lines.join('');
    expect(line).toContain('Request error');
    expect(line).toContain('params: [REDACTED]');
    expect(line).not.toContain('Jordan');
    expect(line).not.toContain('Main St');
    expect(line).not.toContain('fake.ts');
  });

  it.each([
    { typed: '123 45 6789', masked: '[REDACTED-SSN]' },
    { typed: '123.45.6789', masked: '[REDACTED-SSN]' },
    { typed: 'call 410 555 1234', masked: 'call 410 555 1234' },
  ])('masks an SSN split by space or dot ($typed)', ({ typed, masked }) => {
    expect(redact(typed)).toBe(masked);
  });

  it('redacts values of denylisted keys entirely', () => {
    const out = redact({
      ssn: '123-45-6789',
      firstName: 'Jordan',
      lastName: 'Sample',
      wages: SAMPLE_WAGES,
      dateOfBirth: '1990-01-01',
      address: '123 Main St',
      agi: SAMPLE_AGI,
      routingNumber: '021000021',
      bankAccount: '12345678',
      safeField: 'keep me',
    }) as Record<string, unknown>;

    expect(out.ssn).toBe('[REDACTED]');
    expect(out.firstName).toBe('[REDACTED]');
    expect(out.lastName).toBe('[REDACTED]');
    expect(out.wages).toBe('[REDACTED]');
    expect(out.dateOfBirth).toBe('[REDACTED]');
    expect(out.address).toBe('[REDACTED]');
    expect(out.agi).toBe('[REDACTED]');
    expect(out.routingNumber).toBe('[REDACTED]');
    expect(out.bankAccount).toBe('[REDACTED]');
    expect(out.safeField).toBe('keep me');
  });

  it('handles nested objects and arrays recursively', () => {
    const out = redact({
      taxpayer: { firstName: 'Jordan', ssn: '111-22-3333' },
      dependents: [
        { name: 'Kid', ssn: '222-33-4444' },
        { note: 'seen at 333-44-5555' },
      ],
      meta: { deep: { deeper: { address: '456 Elm' } } },
      // The sample above fixes this shape; redact keeps keys and nesting.
    }) as RedactedNested;

    expect(out.taxpayer.firstName).toBe('[REDACTED]');
    expect(out.taxpayer.ssn).toBe('[REDACTED]');
    expect(out.dependents[0].ssn).toBe('[REDACTED]');
    expect(out.dependents[1].note).toBe('seen at [REDACTED-SSN]');
    expect(out.meta.deep.deeper.address).toBe('[REDACTED]');
  });

  it('does not crash on circular references', () => {
    const a: { name: string; self?: unknown } = { name: 'x' };
    a.self = a;
    // redact returns an object with the same keys for an object input.
    const out = redact(a) as { self: unknown };
    expect(out.self).toBe('[Circular]');
  });

  it('redacts Error message/stack contents', () => {
    const err = new Error('failure with ssn 123-45-6789');
    // redact turns an Error into { name, message, stack }.
    const out = redact(err) as { message: string };
    expect(out.message).toBe('failure with ssn [REDACTED-SSN]');
    expect(out.message).not.toContain('123-45-6789');
  });
});

describe('createLogger output', () => {
  it('never emits FTI to stdout', () => {
    const writes = captureStdout();

    const log = createLogger('test');
    log.info('processing return', {
      ssn: '123-45-6789',
      firstName: 'Jordan',
      taxYear: SAMPLE_TAX_YEAR,
    });

    const blob = writes.join('');
    expect(blob).not.toContain('123-45-6789');
    expect(blob).not.toContain('Jordan');
    expect(blob).toContain('[REDACTED]');
    expect(blob).toContain(String(SAMPLE_TAX_YEAR)); // non-sensitive field survives
  });

  it('masks SSN embedded in the log message itself', () => {
    const writes = captureStdout();

    const log = createLogger('test');
    log.warn('client 123-45-6789 flagged');

    expect(writes.join('')).not.toContain('123-45-6789');
    expect(writes.join('')).toContain('[REDACTED-SSN]');
  });
});

// Taxpayer values that must never appear in a crash report.
const NAME = 'Jordan Q. Sample';
const EIN = '12-3456789';
const SSNS = ['123-45-6789', '987654321'];
const BANK_ACCOUNT = '000123456789';
const ROUTING = '021000021';
const MONEY = ['$45,123.67', '4512.33'];
const SENSITIVE = [
  NAME,
  'Jordan',
  EIN,
  ...SSNS,
  BANK_ACCOUNT,
  ROUTING,
  ...MONEY,
];
const FREE_TEXT = `Return for ${NAME} EIN ${EIN} SSN ${SSNS[0]} acct ${BANK_ACCOUNT} routing ${ROUTING} refund ${MONEY[0]}`;

function expectNoTaxpayerData(serialized: string): void {
  for (const value of SENSITIVE) {
    expect(serialized).not.toContain(value);
  }
}

describe('crash reports (GlitchTip via Sentry SDK)', () => {
  it('scrubErrorEvent keeps only safe fields and no taxpayer data', () => {
    const out = scrubErrorEvent({
      event_id: 'abc',
      level: 'error',
      platform: 'node',
      message: FREE_TEXT,
      logentry: { message: FREE_TEXT, params: [NAME] },
      transaction: `POST /api/returns?ein=${EIN}`,
      fingerprint: [NAME],
      tags: { taxpayer: NAME },
      extra: { refund: MONEY[1], note: FREE_TEXT },
      exception: {
        values: [
          {
            type: 'Error',
            value: FREE_TEXT,
            mechanism: { type: 'express', handled: false, data: { n: NAME } },
            stacktrace: {
              frames: [
                {
                  filename: '/app/server/returns/returns.service.ts',
                  function: 'calculate',
                  lineno: 42,
                  colno: 7,
                  in_app: true,
                  context_line: `const name = '${NAME}';`,
                  vars: { taxpayerName: NAME, amount: MONEY[0] },
                },
              ],
            },
          },
        ],
      },
      request: {
        method: 'POST',
        url: `https://vita.agency.example.gov/api/returns/r1?ein=${EIN}&acct=${BANK_ACCOUNT}`,
        query_string: `ein=${EIN}`,
        data: { name: NAME, wages: MONEY[0], routing: ROUTING },
        cookies: { 'connect.sid': 's%3Asecret' },
        env: { REMOTE_ADDR: '10.0.0.1' },
        headers: {
          authorization: 'Bearer abc',
          cookie: 'connect.sid=s%3Asecret',
          'x-taxpayer-name': NAME,
          referer: `https://vita.agency.example.gov/?ein=${EIN}`,
          'user-agent': 'test-agent',
        },
      },
      user: { id: 'u1', email: 'taxpayer@example.com', username: NAME },
      contexts: {
        runtime: { name: 'node', version: 'v22' },
        taxpayer: { name: NAME, ein: EIN },
      },
      breadcrumbs: [
        {
          category: 'console',
          message: FREE_TEXT,
          data: { acct: BANK_ACCOUNT },
        },
      ],
    } as Sentry.ErrorEvent);

    expectNoTaxpayerData(JSON.stringify(out));
    expect(out.exception?.values?.[0]).toEqual({
      type: 'Error',
      mechanism: { type: 'express', handled: false },
      stacktrace: {
        frames: [
          {
            filename: '/app/server/returns/returns.service.ts',
            function: 'calculate',
            lineno: 42,
            colno: 7,
            in_app: true,
          },
        ],
      },
    });
    expect(out.request).toEqual({
      method: 'POST',
      url: '/api/returns/r1',
      headers: { 'user-agent': 'test-agent' },
    });
    expect(out.contexts).toEqual({ runtime: { name: 'node', version: 'v22' } });
    expect(out.breadcrumbs).toEqual([{ category: 'console' }]);
    for (const key of [
      'message',
      'logentry',
      'transaction',
      'fingerprint',
      'tags',
      'extra',
      'user',
    ]) {
      expect(out).not.toHaveProperty(key);
    }
  });

  it('does not start when SENTRY_DSN is unset, blank or not an http(s) URL', () => {
    const writes: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      writes.push(String(chunk));
      return true;
    });
    expect(startErrorReporting({})).toBe(false);
    expect(startErrorReporting({ SENTRY_DSN: '  ' })).toBe(false);
    expect(writes).toEqual([]);
    expect(startErrorReporting({ SENTRY_DSN: 'not a url' })).toBe(false);
    expect(startErrorReporting({ SENTRY_DSN: 'ftp://k@host/1' })).toBe(false);
    expect(writes).toHaveLength(2);
    for (const line of writes) {
      expect(JSON.parse(line)).toMatchObject({
        level: 'warn',
        message:
          'SENTRY_DSN is not a valid https URL (http allowed on localhost only); crash reporting is off',
      });
    }
    expect(Sentry.isInitialized()).toBe(false);
  });

  it('starts with personal-data collection, tracing and sessions off', async () => {
    try {
      expect(
        startErrorReporting({
          SENTRY_DSN: 'https://public@glitchtip.agency.example.gov/1',
        }),
      ).toBe(true);
      const options = Sentry.getClient()?.getOptions();
      expect(options?.beforeSend).toBe(scrubErrorEvent);
      expect(options?.tracesSampleRate).toBeUndefined();
      expect(options?.sendClientReports).toBe(false);
      expect(
        options?.integrations.map((integration) => integration.name),
      ).not.toContain('ProcessSession');
      expect(options?.dataCollection).toMatchObject({
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
      });
    } finally {
      await Sentry.close();
    }
  });

  it('sends the report with globalThis.fetch to the DSN host, with no taxpayer data in the bytes sent', async () => {
    const sent: { url: string; body: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const body = init.body;
        sent.push({
          url,
          body:
            typeof body === 'string'
              ? body
              : new TextDecoder().decode(body as Uint8Array),
        });
        return new Response('{}', { status: 200 });
      }),
    );
    try {
      expect(
        startErrorReporting({
          SENTRY_DSN: 'https://public@glitchtip.agency.example.gov/7',
        }),
      ).toBe(true);
      Sentry.addBreadcrumb({
        category: 'app',
        message: FREE_TEXT,
        data: { routing: ROUTING, amount: MONEY[1] },
      });
      Sentry.withScope((scope) => {
        scope.setUser({ id: 'u1', username: NAME });
        scope.setExtra('refund', MONEY[1]);
        scope.setTag('taxpayer', NAME);
        scope.setContext('taxpayer', { name: NAME, ein: EIN });
        Sentry.captureException(new TypeError(FREE_TEXT));
      });
      expect(await Sentry.flush(2000)).toBe(true);
    } finally {
      await Sentry.close();
      vi.unstubAllGlobals();
    }

    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) {
      expect(new URL(request.url).hostname).toBe(
        'glitchtip.agency.example.gov',
      );
      expectNoTaxpayerData(request.body);
    }
    const all = sent.map((r) => r.body).join('\n');
    expect(all).toContain('"type":"TypeError"');
  });

  it('redacts snake_case PII/secret keys, PINs, credentials, and binary Buffers', () => {
    const out = redact({
      date_of_birth: '1980-01-02',
      bank_account_number: '1234567890',
      depositor_account_num: '99887766',
      first_name: 'Pat',
      last_name: 'Example',
      typed_name: 'Pat Example',
      ero_pin: '54321',
      pin: '12345',
      passphrase: 'correct horse battery staple',
      form1040_xml: '<Return/>',
      payload_bytes: Buffer.from('secret-pdf-bytes'),
      view_bytes: new Uint8Array([1, 2, 3]),
      pinning_status: 'ok',
    }) as Record<string, unknown>;

    for (const key of [
      'date_of_birth',
      'bank_account_number',
      'depositor_account_num',
      'first_name',
      'last_name',
      'typed_name',
      'ero_pin',
      'pin',
      'passphrase',
      'form1040_xml',
    ]) {
      expect(out[key], key).toBe('[REDACTED]');
    }
    expect(out.payload_bytes).toBe('[REDACTED-BINARY]');
    expect(out.view_bytes).toBe('[REDACTED-BINARY]');
    expect(out.pinning_status).toBe('ok');
  });

  it('excludes 4xx and PostgreSQL 23505 errors from Express crash reporting while capturing 5xx', async () => {
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = init.body;
        sent.push(
          typeof body === 'string'
            ? body
            : new TextDecoder().decode(body as Uint8Array),
        );
        return new Response('{}', { status: 200 });
      }),
    );
    const { default: express } = await import('express');
    const { default: request } = await import('supertest');
    const { attachErrorReporting } = await import('../../server/platform/errorHandler');
    try {
      expect(
        startErrorReporting({
          SENTRY_DSN: 'https://public@glitchtip.agency.example.gov/9',
        }),
      ).toBe(true);
      const app = express();
      app.get('/bad', (_req, _res, next) => next(Object.assign(new Error('bad input'), { statusCode: 400 })));
      app.get('/dup', (_req, _res, next) => next(Object.assign(new Error('duplicate'), { code: '23505' })));
      app.get('/boom', (_req, _res, next) => next(new RangeError('boom')));
      attachErrorReporting(app);
      app.use((err: Error & { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        res.status(err.statusCode ?? (err.code === '23505' ? 409 : 500)).json({ ok: false });
      });

      await request(app).get('/bad').expect(400);
      await request(app).get('/dup').expect(409);
      await Sentry.flush(500);
      expect(sent).toEqual([]);

      await request(app).get('/boom').expect(500);
      expect(await Sentry.flush(2000)).toBe(true);
      expect(sent.join('\n')).toContain('"type":"RangeError"');
    } finally {
      await Sentry.close();
      vi.unstubAllGlobals();
    }
  });
});
