import assert from 'node:assert/strict';
import test from 'node:test';
import { ReferralRequestSchema } from '../../server/integrations/ieeBenefitScreeningReferral.routes';

test('referral route accepts only minimum screening inputs', () => {
  const parsed = ReferralRequestSchema.safeParse({
    intakeSessionId: 'session-a',
    jurisdictionCode: 'pa',
    householdSize: 2,
    children: 1,
    expiresAt: '2026-09-20T18:00:00.000Z',
  });
  assert.equal(parsed.success, true);
  assert.equal('annualIncome' in (parsed.success ? parsed.data : {}), false);
  assert.equal('filingStatus' in (parsed.success ? parsed.data : {}), false);
});

test('referral route rejects submitted tax or credit fields', () => {
  const parsed = ReferralRequestSchema.safeParse({
    intakeSessionId: 'session-a',
    householdSize: 2,
    annualIncome: 18_000,
    filingStatus: 'single',
    federalEitcAmount: 4_000,
  });
  assert.equal(parsed.success, false);
});