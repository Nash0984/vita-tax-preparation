/**
 * Effective-dated parameter lookups, tested the way PolicyEngine tests its
 * rules: a table of cases, one row for each date boundary.
 *
 * Part 1 is a hand-written table. Part 2 builds boundary rows from the data
 * itself, so a new record gets its boundaries tested without a new test.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import incomeTaxParameterData from './data/income-tax-parameters.json';
import marylandIncomeTaxParameterData from './data/maryland-income-tax-parameters.json';
import marylandStateTaxTableData from './data/maryland-state-tax-tables.json';
import {
  ManualReviewRequiredError,
  getIncomeTaxPolicyRecordAsOfDate,
  listIncomeTaxPolicyRecordsAsOfDate,
} from './index';

const ALL_RECORDS = [
  ...incomeTaxParameterData.parameters,
  ...marylandIncomeTaxParameterData.parameters,
  ...marylandStateTaxTableData.parameters,
];

const dayBefore = (iso: string) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const dayAfter = (iso: string) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

interface Case {
  key: string;
  jurisdiction: string;
  asOf: string;
  /** effectiveFrom of the record that must answer, or 'none' when nothing may. */
  expect: string;
}

const HAND_WRITTEN: Case[] = [
  // One tax year per key. The year ends on December 31 and the next begins on January 1.
  {key: 'federal.income_tax.standard_deduction.2025', jurisdiction: 'US', asOf: '2024-12-31', expect: 'none'},
  {key: 'federal.income_tax.standard_deduction.2025', jurisdiction: 'US', asOf: '2025-01-01', expect: '2025-01-01'},
  {key: 'federal.income_tax.standard_deduction.2025', jurisdiction: 'US', asOf: '2025-12-31', expect: '2025-01-01'},
  {key: 'federal.income_tax.standard_deduction.2025', jurisdiction: 'US', asOf: '2026-01-01', expect: 'none'},
  // The new CTC earned-income limit is defined for 2024 and 2025 only.
  {key: 'federal.income_tax.ctc.refundable_earned_income.2025', jurisdiction: 'US', asOf: '2025-06-30', expect: '2025-01-01'},
  {key: 'federal.income_tax.ctc.refundable_earned_income.2025', jurisdiction: 'US', asOf: '2026-01-01', expect: 'none'},
  // Pennsylvania, 2025 only.
  {key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2024-12-31', expect: 'none'},
  {key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-01-01', expect: '2025-01-01'},
  {key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-12-31', expect: '2025-01-01'},
  {key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2026-01-01', expect: 'none'},
  // Maryland, 2024 then 2025: the day the year turns, the record changes.
  {key: 'md.income_tax.brackets.2024', jurisdiction: 'MD', asOf: '2024-12-31', expect: '2024-01-01'},
  {key: 'md.income_tax.brackets.2024', jurisdiction: 'MD', asOf: '2025-01-01', expect: 'none'},
  {key: 'md.income_tax.brackets.2025', jurisdiction: 'MD', asOf: '2024-12-31', expect: 'none'},
  {key: 'md.income_tax.brackets.2025', jurisdiction: 'MD', asOf: '2025-01-01', expect: '2025-01-01'},
  // Philadelphia wage tax changes on July 1, in the middle of a calendar year.
  {key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', asOf: '2024-06-30', expect: 'none'},
  {key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', asOf: '2024-07-01', expect: '2024-07-01'},
  {key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', asOf: '2025-06-30', expect: '2024-07-01'},
  {key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', asOf: '2025-07-01', expect: '2025-07-01'},
  {key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', asOf: '2026-06-30', expect: '2025-07-01'},
  {key: 'philadelphia.wage_tax.resident_rate', jurisdiction: 'PHL', asOf: '2026-07-01', expect: 'none'},
];

for (const row of HAND_WRITTEN) {
  test(`${row.key} (${row.jurisdiction}) as of ${row.asOf} gives ${row.expect}`, () => {
    if (row.expect === 'none') {
      assert.throws(
        () => getIncomeTaxPolicyRecordAsOfDate(row.key, row.jurisdiction, row.asOf),
        ManualReviewRequiredError,
      );
      return;
    }
    const record = getIncomeTaxPolicyRecordAsOfDate(row.key, row.jurisdiction, row.asOf);
    assert.equal(record.effectiveFrom, row.expect);
    assert.equal(record.key, row.key);
  });
}

test('a date that is not a calendar date is refused, not normalized', () => {
  for (const bad of ['2025-02-30', '2025-13-01', '25-01-01', '', 'today']) {
    assert.throws(
      () => getIncomeTaxPolicyRecordAsOfDate('pa.income_tax.flat_rate', 'PA', bad),
      ManualReviewRequiredError,
    );
  }
});

test('a jurisdiction that does not own the key is refused', () => {
  assert.throws(
    () => getIncomeTaxPolicyRecordAsOfDate('pa.income_tax.flat_rate', 'MD', '2025-06-01'),
    ManualReviewRequiredError,
  );
});

test('every approved record answers on its first and last day and not outside them', () => {
  const approved = ALL_RECORDS.filter((r) => r.status === 'approved');
  assert.ok(approved.length > 40);
  for (const record of approved) {
    const at = (date: string) => {
      try {
        return getIncomeTaxPolicyRecordAsOfDate(record.key, record.jurisdictionCode, date);
      } catch (error) {
        assert.ok(error instanceof ManualReviewRequiredError, `${record.key} ${date}`);
        return null;
      }
    };
    assert.equal(at(record.effectiveFrom)?.effectiveFrom, record.effectiveFrom, `${record.key} first day`);
    if (record.effectiveThrough) {
      assert.equal(at(record.effectiveThrough)?.effectiveFrom, record.effectiveFrom, `${record.key} last day`);
      assert.notEqual(at(dayAfter(record.effectiveThrough))?.effectiveFrom, record.effectiveFrom, `${record.key} after`);
    }
    assert.notEqual(at(dayBefore(record.effectiveFrom))?.effectiveFrom, record.effectiveFrom, `${record.key} before`);
  }
});

test('no two approved records for one key and jurisdiction overlap', () => {
  const groups = new Map<string, typeof ALL_RECORDS>();
  for (const record of ALL_RECORDS.filter((r) => r.status === 'approved')) {
    const id = `${record.jurisdictionCode}|${record.key}`;
    groups.set(id, [...(groups.get(id) ?? []), record]);
  }
  for (const [id, records] of groups) {
    const sorted = [...records].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    sorted.slice(1).forEach((current, index) => {
      const previous = sorted[index]!;
      assert.ok(
        previous.effectiveThrough !== null && previous.effectiveThrough < current.effectiveFrom,
        `${id}: ${previous.effectiveFrom}..${previous.effectiveThrough} overlaps ${current.effectiveFrom}`,
      );
    });
  }
});

test('the record carries its citation, source and dates and cannot be edited through the result', () => {
  const record = getIncomeTaxPolicyRecordAsOfDate('pa.income_tax.flat_rate', 'PA', '2025-06-01');
  assert.match(record.citation, /Pennsylvania/);
  assert.match(record.sourceUrl, /^https:\/\//);
  assert.equal(record.effectiveThrough, '2025-12-31');
  record.citation = 'changed by a caller';
  const again = getIncomeTaxPolicyRecordAsOfDate('pa.income_tax.flat_rate', 'PA', '2025-06-01');
  assert.match(again.citation, /Pennsylvania/);
});

test('listing as of a date returns the records in force, by jurisdiction', () => {
  const us = listIncomeTaxPolicyRecordsAsOfDate('2025-06-01', 'US');
  assert.ok(us.length > 5);
  assert.ok(us.every((r) => r.jurisdictionCode === 'US'));
  assert.ok(us.every((r) => r.effectiveFrom <= '2025-06-01' && (r.effectiveThrough === null || r.effectiveThrough >= '2025-06-01')));
  assert.ok(us.some((r) => r.key === 'federal.income_tax.standard_deduction.2025'));
  assert.ok(!us.some((r) => r.key === 'federal.income_tax.standard_deduction.2024'));
  const pa = listIncomeTaxPolicyRecordsAsOfDate('2025-06-01', 'PA');
  assert.deepEqual(pa.map((r) => r.key).sort(), [
    'pa.income_tax.flat_rate',
    'pa.tax_forgiveness.schedule_sp.2025',
    'pa.working_pennsylvanians_tax_credit.federal_eitc_percent',
  ]);
  assert.deepEqual(listIncomeTaxPolicyRecordsAsOfDate('2031-01-01', 'PA'), []);
  assert.throws(() => listIncomeTaxPolicyRecordsAsOfDate('2025-02-30', 'US'), ManualReviewRequiredError);
});

test('listing returns approved records only and never a pending one', () => {
  const everything = listIncomeTaxPolicyRecordsAsOfDate('2025-06-01');
  assert.ok(everything.every((r) => r.status === 'approved'));
});

// ---- Source gaps: a ratchet. The list may shrink. It may not grow. ---------

interface Gaps {
  publishedOnMissing: string[];
  citationNamesNoSection: string[];
}
const gapsFile = JSON.parse(readFileSync(new URL('./data/source-gaps.json', import.meta.url), 'utf8')) as Gaps;
const recordId = (r: (typeof ALL_RECORDS)[number]) => `${r.jurisdictionCode}|${r.key}|${r.effectiveFrom}`;
// A citation names a specific provision or document: a section sign, "section", "Sec.",
// a revenue procedure, a code, a Pub or form number, or a printed page.
// Matches "26 U.S.C. § 32" and "Rev. Proc. 2024-40, section 2.06". Rejects "Wage Tax Rates".
const SPECIFIC = /§|\bsection\b|\bsec\.|rev\. proc|p\.l\.|\bP\.S\.|IRC \d|pub(lication)? \d|instructions?\b|printed pages?|\bform\b/i;

test('every record states when its source was published, or says that it is not known', () => {
  const gaps = ALL_RECORDS.filter((r) => {
    const record = r as {publishedOn?: string; publishedOnStatus?: string};
    return !record.publishedOn && record.publishedOnStatus !== 'unknown';
  });
  assert.deepEqual(gaps.map(recordId), [], 'add publishedOn (YYYY-MM-DD) or publishedOnStatus "unknown"');
});

test('publication dates, when given, are calendar dates', () => {
  for (const r of ALL_RECORDS) {
    const {publishedOn} = r as {publishedOn?: string};
    if (publishedOn !== undefined) assert.equal(new Date(`${publishedOn}T00:00:00Z`).toISOString().slice(0, 10), publishedOn, recordId(r));
  }
});

test('source gaps do not grow: new records name a publication date and a specific section', () => {
  const missingDate = ALL_RECORDS.filter((r) => !(r as {publishedOn?: string}).publishedOn).map(recordId).sort();
  assert.deepEqual(missingDate, [...gapsFile.publishedOnMissing].sort());
  const vague = ALL_RECORDS.filter((r) => !SPECIFIC.test(r.citation)).map(recordId).sort();
  assert.deepEqual(vague, [...gapsFile.citationNamesNoSection].sort());
});
