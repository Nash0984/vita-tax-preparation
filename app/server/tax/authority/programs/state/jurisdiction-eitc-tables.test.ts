import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  getCaliforniaEitcIncomeLimitExclusiveCents,
  getFederalEducationCreditPhaseoutParameters,
  getFederalEitcParameters,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from './jurisdiction-eitc-tables';

test('uses tax-year federal and California EITC parameters', () => {
  assert.equal(JURISDICTION_EITC_TAX_YEAR, 2025);
  assert.equal(
    getFederalEitcParameters(JURISDICTION_EITC_TAX_YEAR)[3]
      .phaseOutEnd.other * 100,
    6_155_500,
  );
  assert.equal(
    getCaliforniaEitcIncomeLimitExclusiveCents(
      'caleitc',
      JURISDICTION_EITC_TAX_YEAR,
    ),
    3_290_100,
  );
  assert.equal(
    getCaliforniaEitcIncomeLimitExclusiveCents(
      'yctc',
      JURISDICTION_EITC_TAX_YEAR,
    ),
    3_290_100,
  );
});

test('resolves education-credit phase-out amounts by filing-status group', () => {
  assert.deepEqual(getFederalEducationCreditPhaseoutParameters(2024), {
    phaseOutStartCents: {joint: 16_000_000, other: 8_000_000},
    phaseOutEndCents: {joint: 18_000_000, other: 9_000_000},
  });
});

test('requires policy data for unsupported education-credit tax years', () => {
  assert.throws(
    () => getFederalEducationCreditPhaseoutParameters(2023),
    ManualReviewRequiredError,
  );
});
