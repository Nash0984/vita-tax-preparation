import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { loadConfigFromFile, type ProxyOptions } from 'vite';

test('VITA proxies API requests at both root and artifact base paths', async () => {
  const previousBasePath = process.env.BASE_PATH;
  try {
    for (const base of ['/', '/jawn-vita-efile-diy/']) {
      process.env.BASE_PATH = base;
      const result = await loadConfigFromFile(
        { command: 'serve', mode: 'development' },
        path.join(import.meta.dirname, 'vite.config.ts'),
      );
      assert.ok(result);
      const prefix = base.replace(/\/$/, '');
      const proxy = result.config.server?.proxy?.[`${prefix}/api`];
      assert.ok(proxy && typeof proxy !== 'string');
      const options = proxy as ProxyOptions;
      assert.equal(
        options.target,
        process.env.VITA_API_PROXY_TARGET ?? 'http://127.0.0.1:3004',
      );
      assert.ok(options.rewrite);
      assert.equal(
        options.rewrite(`${prefix}/api/health/ready`),
        '/api/health/ready',
      );
      assert.equal(
        options.rewrite(`${prefix}/api/tax-returns?year=2026`),
        '/api/tax-returns?year=2026',
      );
    }
  } finally {
    if (previousBasePath === undefined) {
      delete process.env.BASE_PATH;
    } else {
      process.env.BASE_PATH = previousBasePath;
    }
  }
});
