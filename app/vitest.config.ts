import { configDefaults, defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'source'),
      '@shared': path.resolve(import.meta.dirname, 'shared'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'server/**/*.test.ts'],
    exclude: [
      ...configDefaults.exclude,
      'tests/services/ieeBenefitScreeningReferral.service.test.ts',
      'tests/services/ieeBenefitScreeningReferral.routes.test.ts',
      // node:test files, run by the tsx --test step of the test script.
      'server/tax/neuroSymbolicHybridGateway.test.ts',
      'server/tax/authority/programs/state/jurisdiction-eitc-tables.test.ts',
    ],
    testTimeout: 30000,
  },
});
