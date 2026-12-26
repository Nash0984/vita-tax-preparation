/**
 * Date lookup and source provenance of policy parameters.
 *
 * Each table row is one date boundary. A row names the date asked for and the
 * result expected: the record found, or the reason the lookup fails closed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ManualReviewRequiredError,
  describePolicyParameterSource,
  getIncomeTaxPolicyRecordAsOfDate,
  getIncomeTaxPolicyValueAsOfDate,
  resolvePolicyParameter,
  versionedPolicyParameterSchema,
  type VersionedPolicyParameter,
} from './index';
import { incomeTaxPolicyDocument } from './parameterAuthority';
import marylandIncomeTaxParameterData from './data/maryland-income-tax-parameters.json';
import marylandStateTaxTableData from './data/maryland-state-tax-tables.json';
import sourceGapsData from './data/source-gaps.json';

const record = (overrides: Partial<VersionedPolicyParameter>): VersionedPolicyParameter => ({
  key: 'test.rate',
  jurisdictionCode: 'US',
  value: FIRST_VALUE,
  unit: 'rate',
  effectiveFrom: '2025-07-01',
  effectiveThrough: '2025-12-31',
  status: 'approved',
  citation: '26 U.S.C. § 1(j)',
  sourceUrl: 'https://example.gov/policy',
  ...overrides,
});

type Outcome = 'found' | 'missing' | 'invalid';

const FIRST_VALUE = 1;
const SUCCESSOR_VALUE = 2;
const SHA256_HEX_LENGTH = 64;
const PA_FLAT_RATE = 0.0307;
const TAMPERED_VALUE = 99;

/** A closed record that runs 2025-07-01 through 2025-12-31, then a successor that is open ended. */
const closedThenOpen = [
  record({ value: FIRST_VALUE, effectiveFrom: '2025-07-01', effectiveThrough: '2025-12-31' }),
  record({ value: SUCCESSOR_VALUE, effectiveFrom: '2026-01-01', effectiveThrough: null }),
];

const boundaryRows: ReadonlyArray<{ name: string; asOf: string; outcome: Outcome; value?: number }> = [
  { name: 'day before the first record starts', asOf: '2025-06-30', outcome: 'missing' },
  { name: 'first day of the first record', asOf: '2025-07-01', outcome: 'found', value: FIRST_VALUE },
  { name: 'day inside the first record', asOf: '2025-10-15', outcome: 'found', value: FIRST_VALUE },
  { name: 'last day of the first record', asOf: '2025-12-31', outcome: 'found', value: FIRST_VALUE },
  { name: 'first day of the open ended successor', asOf: '2026-01-01', outcome: 'found', value: SUCCESSOR_VALUE },
  { name: 'far future day inside the open ended record', asOf: '2099-12-31', outcome: 'found', value: SUCCESSOR_VALUE },
  { name: 'leap day that does not exist', asOf: '2025-02-29', outcome: 'invalid' },
  { name: 'date in the wrong format', asOf: '2025-7-1', outcome: 'invalid' },
  { name: 'empty date', asOf: '', outcome: 'invalid' },
];

boundaryRows.forEach(row => {
  test(`date lookup, ${row.name}: ${row.asOf || '(empty)'} is ${row.outcome}`, () => {
    const lookup = { key: 'test.rate', jurisdictionCode: 'US', asOfDate: row.asOf };
    if (row.outcome === 'found') {
      assert.equal(resolvePolicyParameter(closedThenOpen, lookup).value, row.value);
      return;
    }
    assert.throws(
      () => resolvePolicyParameter(closedThenOpen, lookup),
      (error: unknown) =>
        error instanceof ManualReviewRequiredError && error.reason === row.outcome,
    );
  });
});

const statusRows: ReadonlyArray<{ name: string; status: VersionedPolicyParameter['status']; found: boolean }> = [
  { name: 'approved record resolves', status: 'approved', found: true },
  { name: 'pending record never resolves', status: 'pending', found: false },
  { name: 'rejected record never resolves', status: 'rejected', found: false },
];

statusRows.forEach(row => {
  test(`date lookup by status, ${row.name}`, () => {
    const lookup = { key: 'test.rate', jurisdictionCode: 'US', asOfDate: '2025-09-01' };
    const records = [record({ status: row.status })];
    if (row.found) assert.equal(resolvePolicyParameter(records, lookup).value, FIRST_VALUE);
    else assert.throws(() => resolvePolicyParameter(records, lookup), ManualReviewRequiredError);
  });
});

test('date lookup fails closed when two approved records overlap by one day', () => {
  const overlapping = [
    record({ value: FIRST_VALUE, effectiveFrom: '2025-01-01', effectiveThrough: '2025-06-30' }),
    record({ value: SUCCESSOR_VALUE, effectiveFrom: '2025-06-30', effectiveThrough: '2025-12-31' }),
  ];
  const lookupFor = (asOfDate: string) => ({ key: 'test.rate', jurisdictionCode: 'US', asOfDate });
  assert.equal(resolvePolicyParameter(overlapping, lookupFor('2025-06-29')).value, FIRST_VALUE);
  assert.throws(
    () => resolvePolicyParameter(overlapping, lookupFor('2025-06-30')),
    (error: unknown) => error instanceof ManualReviewRequiredError && error.reason === 'ambiguous',
  );
  assert.equal(resolvePolicyParameter(overlapping, lookupFor('2025-07-01')).value, SUCCESSOR_VALUE);
});

test('a record that ends before it starts is rejected by the schema', () => {
  assert.equal(
    versionedPolicyParameterSchema.safeParse(
      record({ effectiveFrom: '2025-07-01', effectiveThrough: '2025-06-30' }),
    ).success,
    false,
  );
});

const publicationRows: ReadonlyArray<{ name: string; publishedOn: unknown; valid: boolean }> = [
  { name: 'a calendar date', publishedOn: '2024-10-22', valid: true },
  { name: 'null, meaning not recorded', publishedOn: null, valid: true },
  { name: 'a date that does not exist', publishedOn: '2024-02-30', valid: false },
  { name: 'a date with a time', publishedOn: '2024-10-22T00:00:00Z', valid: false },
  { name: 'a year only', publishedOn: '2024', valid: false },
];

publicationRows.forEach(row => {
  test(`publication date accepts ${row.name}`, () => {
    const parsed = versionedPolicyParameterSchema.safeParse({ ...record({}), publishedOn: row.publishedOn });
    assert.equal(parsed.success, row.valid);
  });
});

const realRows: ReadonlyArray<{
  name: string;
  key: string;
  jurisdiction: string;
  unit: string;
  asOf: string;
  effectiveFrom?: string;
  effectiveThrough?: string | null;
  outcome: Outcome;
}> = [
  { name: 'federal brackets 2025, day before', key: 'federal.income_tax.brackets.2025', jurisdiction: 'US', unit: 'USD taxable income and marginal rate', asOf: '2024-12-31', outcome: 'missing' },
  { name: 'federal brackets 2025, first day', key: 'federal.income_tax.brackets.2025', jurisdiction: 'US', unit: 'USD taxable income and marginal rate', asOf: '2025-01-01', effectiveFrom: '2025-01-01', effectiveThrough: '2025-12-31', outcome: 'found' },
  { name: 'federal brackets 2025, last day', key: 'federal.income_tax.brackets.2025', jurisdiction: 'US', unit: 'USD taxable income and marginal rate', asOf: '2025-12-31', effectiveFrom: '2025-01-01', effectiveThrough: '2025-12-31', outcome: 'found' },
  { name: 'federal brackets 2025, day after', key: 'federal.income_tax.brackets.2025', jurisdiction: 'US', unit: 'USD taxable income and marginal rate', asOf: '2026-01-01', outcome: 'missing' },
  { name: 'Philadelphia resident wage tax, last day of the first rate', key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', unit: 'decimal rate', asOf: '2025-06-30', effectiveFrom: '2024-07-01', effectiveThrough: '2025-06-30', outcome: 'found' },
  { name: 'Philadelphia resident wage tax, first day of the next rate', key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', unit: 'decimal rate', asOf: '2025-07-01', effectiveFrom: '2025-07-01', effectiveThrough: '2026-06-30', outcome: 'found' },
  { name: 'Philadelphia resident wage tax, before the first rate', key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', unit: 'decimal rate', asOf: '2024-06-30', outcome: 'missing' },
  { name: 'Pennsylvania flat rate, wrong unit', key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', unit: 'USD', asOf: '2025-06-01', outcome: 'invalid' },
  { name: 'Pennsylvania flat rate, bad date', key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', unit: 'decimal rate', asOf: '2025-13-01', outcome: 'invalid' },
];

realRows.forEach(row => {
  test(`record lookup, ${row.name}`, () => {
    if (row.outcome === 'found') {
      const found = getIncomeTaxPolicyRecordAsOfDate(row.key, row.jurisdiction, row.asOf, row.unit);
      assert.equal(found.key, row.key);
      assert.equal(found.effectiveFrom, row.effectiveFrom);
      assert.equal(found.effectiveThrough, row.effectiveThrough);
      assert.equal(found.status, 'approved');
      return;
    }
    assert.throws(
      () => getIncomeTaxPolicyRecordAsOfDate(row.key, row.jurisdiction, row.asOf, row.unit),
      (error: unknown) =>
        error instanceof ManualReviewRequiredError && error.reason === row.outcome,
    );
  });
});

test('the value lookup and the record lookup return the same value', () => {
  const unit = 'decimal rate';
  const record = getIncomeTaxPolicyRecordAsOfDate('pa.income_tax.flat_rate', 'PA', '2025-06-01', unit);
  assert.equal(getIncomeTaxPolicyValueAsOfDate('pa.income_tax.flat_rate', 'PA', '2025-06-01', unit), record.value);
});

test('the record lookup returns a copy that cannot change the source data', () => {
  const first = getIncomeTaxPolicyRecordAsOfDate('pa.income_tax.flat_rate', 'PA', '2025-06-01', 'decimal rate');
  first.value = TAMPERED_VALUE;
  first.citation = 'changed';
  const second = getIncomeTaxPolicyRecordAsOfDate('pa.income_tax.flat_rate', 'PA', '2025-06-01', 'decimal rate');
  assert.equal(second.value, PA_FLAT_RATE);
  assert.notEqual(second.citation, 'changed');
});

const hashRows: ReadonlyArray<{ name: string; hash?: string; status?: 'not_captured'; valid: boolean }> = [
  { name: 'a document hash', hash: 'a'.repeat(SHA256_HEX_LENGTH), valid: true },
  { name: 'no hash, and says it was not captured', status: 'not_captured', valid: true },
  { name: 'neither a hash nor a reason', valid: false },
  { name: 'both a hash and the not captured status', hash: 'a'.repeat(SHA256_HEX_LENGTH), status: 'not_captured', valid: false },
];

hashRows.forEach(row => {
  test(`source evidence with ${row.name} is ${row.valid ? 'accepted' : 'refused'}`, () => {
    const sourceEvidence = {
      ...(row.hash && { documentSha256: row.hash }),
      ...(row.status && { documentHashStatus: row.status }),
      retrievedAt: '2026-01-01T00:00:00.000Z',
      supportingQuotes: ['quote'],
    };
    assert.equal(versionedPolicyParameterSchema.safeParse(record({ sourceEvidence })).success, row.valid);
  });
});

test('source description carries citation, dates and review state, and null when no publication date is recorded', () => {
  const described = describePolicyParameterSource(
    record({ publishedOn: '2024-10-22', sourceEvidence: undefined }),
  );
  assert.deepEqual(described, {
    key: 'test.rate',
    jurisdictionCode: 'US',
    unit: 'rate',
    citation: '26 U.S.C. § 1(j)',
    sourceUrl: 'https://example.gov/policy',
    publishedOn: '2024-10-22',
    publishedOnStatus: 'recorded',
    effectiveFrom: '2025-07-01',
    effectiveThrough: '2025-12-31',
    evidenceReview: 'none',
  });
  assert.equal(describePolicyParameterSource(record({})).publishedOn, null);
  const evidence = {
    documentSha256: 'a'.repeat(SHA256_HEX_LENGTH),
    retrievedAt: '2026-01-01T00:00:00.000Z',
    supportingQuotes: ['quote'],
  };
  assert.equal(describePolicyParameterSource(record({ sourceEvidence: evidence })).evidenceReview, 'unverified');
  assert.equal(
    describePolicyParameterSource(record({ sourceEvidence: { ...evidence, reviewStatus: 'verified' } })).evidenceReview,
    'verified',
  );
});

// Source rules for the income-tax records. A record may be read by the app only when
// it names where in a source the value comes from.
const incomeTaxRecords: VersionedPolicyParameter[] = [
  ...incomeTaxPolicyDocument.parameters,
  ...marylandIncomeTaxParameterData.parameters,
  ...marylandStateTaxTableData.parameters,
] as VersionedPolicyParameter[];

/**
 * A section, worksheet, table, instruction number or page that a reader can open.
 * Matches "26 U.S.C. § 25A(d)(1)" and "IRS Revenue Procedure 2025-32, section 4.01".
 * Rejects "Pennsylvania Department of Revenue, Working Pennsylvanians Tax Credit".
 */
const SPECIFIC_LOCATOR =
  /§|\bsections? \d|\bIRC \d|Instructions? \d|Instructions for|Worksheet|\bTables?\b|pages? \d|Schedules? [A-Z0-9]|\bRev\. Proc\. \d|Revenue Procedure \d|Publication \d|Form [A-Z0-9-]+ Instructions|PA-40 Instructions|Form FTB \d+|Form \d+/i;

interface SourceGaps {
  publishedOnMissing: Array<{ jurisdiction: string; parameter: string; effectiveFrom: string }>;
  citationLocatorMissing: string[];
}

/** The ratchet. Both lists in this file must equal what the records show today. */
const gaps = sourceGapsData as SourceGaps;

const gapId = (jurisdiction: string, parameter: string, effectiveFrom: string): string =>
  `${jurisdiction}|${parameter}|${effectiveFrom}`;

test('source-gaps.json lists exactly the records that have no publication date', () => {
  const actual = incomeTaxRecords
    .filter(r => !r.publishedOn)
    .map(r => gapId(r.jurisdictionCode, r.key, r.effectiveFrom))
    .sort();
  const listed = gaps.publishedOnMissing.map(g => gapId(g.jurisdiction, g.parameter, g.effectiveFrom)).sort();
  assert.deepEqual(listed, actual);
});

test('source-gaps.json lists exactly the approved records whose citation names no place in its source', () => {
  const actual = [
    ...new Set(
      incomeTaxRecords
        .filter(r => r.status === 'approved' && !SPECIFIC_LOCATOR.test(r.citation))
        .map(r => r.key),
    ),
  ].sort();
  assert.deepEqual([...gaps.citationLocatorMissing].sort(), actual);
});

test('every income-tax record carries a publication date or says the date is unknown', () => {
  const neither = incomeTaxRecords
    .filter(r => !r.publishedOn && r.publishedOnStatus !== 'unknown')
    .map(r => r.key);
  assert.deepEqual(neither, []);
});

test('a record cannot carry both a publication date and the unknown status', () => {
  const both = versionedPolicyParameterSchema.safeParse({
    ...record({}),
    publishedOn: '2024-10-22',
    publishedOnStatus: 'unknown',
  });
  assert.equal(both.success, false);
});

test('the description reports unknown when no date is recorded and recorded when one is', () => {
  assert.equal(describePolicyParameterSource(record({ publishedOnStatus: 'unknown' })).publishedOnStatus, 'unknown');
  assert.equal(describePolicyParameterSource(record({ publishedOn: '2024-10-22' })).publishedOnStatus, 'recorded');
});

// Accepts "https://www.irs.gov/pub/irs-prior/p970--2024.pdf". Rejects "http://example.gov".
const HTTPS_URL = /^https:\/\//;

test('every income-tax record has an https source URL and a date range that does not run backwards', () => {
  incomeTaxRecords.forEach(r => {
    assert.match(r.sourceUrl, HTTPS_URL, r.key);
    assert.ok(r.effectiveThrough === null || r.effectiveThrough >= r.effectiveFrom, r.key);
  });
});
