import assert from 'node:assert/strict';
import test from 'node:test';
import {ManualReviewRequiredError} from '@workspace/policy-parameters';
import {neuroSymbolicHybridGateway} from './neuroSymbolicHybridGateway';

const baseFacts = {
  taxYear: 2025,
  filingStatus: 'single',
  earnedIncome: 5_000_000,
  adjustedGrossIncome: 5_043_400,
  investmentIncome: 0,
  numberOfQualifyingChildren: 1,
  numberOfOtherDependents: 0,
  stateOfResidence: 'MD',
  usResidentMonths: 12,
  ssn_verified: true,
};

test('applies EITC income boundary for filing status and child count', async () => {
  const result = await neuroSymbolicHybridGateway.verifyTaxCreditEligibility(
    'case-1',
    'eitc',
    baseFacts,
    {proposedAmount: 1},
  );

  assert.equal(result.creditEligibility.eligible, false);
  assert.ok(
    result.symbolicLayer.rulesApplied.some(rule =>
      rule.includes('phase-out boundary'),
    ),
  );
});

test('requires manual review when the tax-year policy record is missing', async () => {
  await assert.rejects(
    neuroSymbolicHybridGateway.verifyTaxCreditEligibility(
      'case-2',
      'eitc',
      {...baseFacts, taxYear: 2035},
      {proposedAmount: 1},
    ),
    ManualReviewRequiredError,
  );
});
