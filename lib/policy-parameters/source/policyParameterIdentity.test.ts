import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getFederalPolicyParameterCatalog,
  ManualReviewRequiredError,
  resolvePolicyParameter,
} from './index';

const source = getFederalPolicyParameterCatalog().find(
  record => record.status === 'approved' && record.jurisdictionCode === 'US',
);
assert.ok(source);
const lookup = {
  key: source.key,
  jurisdictionCode: 'US',
  asOfDate: source.effectiveFrom,
};

void test('published policy keys and jurisdiction codes resolve regardless of casing', () => {
  const mixedCase = {
    ...source,
    key: ` ${source.key.toUpperCase()} `,
    jurisdictionCode: ' uS ',
  };
  assert.equal(resolvePolicyParameter([mixedCase], lookup), mixedCase);
  assert.equal(
    resolvePolicyParameter([source], {
      ...lookup,
      key: source.key.toUpperCase(),
      jurisdictionCode: ' us ',
    }),
    source,
  );
});

void test('declared jurisdiction aliases match case-insensitively without broadening scope', () => {
  const aliases = {[source.key.toUpperCase()]: {uS: [' mD ']}};
  assert.equal(
    resolvePolicyParameter(
      [source],
      {...lookup, jurisdictionCode: 'Md'},
      aliases,
    ),
    source,
  );
  assert.throws(
    () =>
      resolvePolicyParameter(
        [source],
        {...lookup, jurisdictionCode: 'PA'},
        aliases,
      ),
    error =>
      error instanceof ManualReviewRequiredError && error.reason === 'missing',
  );
});

void test('case-folded duplicate records remain ambiguous, not first-match wins', () => {
  assert.throws(
    () =>
      resolvePolicyParameter(
        [
          source,
          {...source, key: source.key.toUpperCase(), jurisdictionCode: 'us'},
        ],
        lookup,
      ),
    error =>
      error instanceof ManualReviewRequiredError &&
      error.reason === 'ambiguous',
  );
});

void test('conflicting alias definitions remain explicit after case normalization', () => {
  assert.throws(
    () =>
      resolvePolicyParameter(
        [source],
        {...lookup, jurisdictionCode: 'MD'},
        {
          [source.key]: {US: ['MD']},
          [source.key.toUpperCase()]: {us: ['PA']},
        },
      ),
    error =>
      error instanceof ManualReviewRequiredError &&
      error.reason === 'ambiguous',
  );
});
