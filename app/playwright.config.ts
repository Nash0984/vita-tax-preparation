import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  testMatch: '**/*.browser.spec.ts',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:43129',
    headless: true,
  },
  webServer: {
    // One Node process with the tsx loader: the tsx CLI relays signals and
    // SIGKILLs a child that does not answer within 30 ms, which cut cleanup short.
    command: 'pnpm exec vite build && node --import tsx/esm tests/browser/taxDocumentBrowserServer.ts',
    url: 'http://127.0.0.1:43129/api/health',
    reuseExistingServer: false,
    timeout: 120_000,
    // The default is SIGKILL, which skips the server's cleanup and leaves its
    // PostgreSQL cluster running. SIGTERM lets it stop the cluster first.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 30_000 },
  },
});