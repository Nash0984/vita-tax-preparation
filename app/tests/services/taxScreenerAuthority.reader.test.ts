import { describe, expect, it } from 'vitest';
import {
  assertTaxScreenerTenant,
  snapshotFromPublicationRow,
} from '../../server/tax/taxScreenerAuthority.reader';
import { TAX_SCREENER_PARAMS_CONTRACT_VERSION } from '../../server/tax/taxScreenerParams.service';

const from = '2024-01-01T00:00:00.000Z';
const to = '2026-12-31T23:59:59.999Z';
const evidence = {
  authorityRevision: 'approved-v1',
  authorityDigest: 'sha256:approved',
  sourceLocator: 'irs://publication/2024',
  sourceRevision: 'rev-2024',
  effectiveFrom: from,
  effectiveTo: to,
};
const p = <T>(value: T) => ({ value, evidence });

function snapshot() {
  return {
    contractVersion: TAX_SCREENER_PARAMS_CONTRACT_VERSION,
    taxYear: 2024,
    fplBySize: { 1: p(15_060), 2: p(20_440) },
    fplAdditionalPerson: p(5_380),
    eitcRates: { 0: p({ rate: 0.0765, maxCredit: 632 }) },
    eitcIncomeLimit: p(63_398),
    jurisdictionEitcPctByState: { MD: p(0.5) },
  };
}

function row(snapshotValue: unknown) {
  return {
    contractVersion: TAX_SCREENER_PARAMS_CONTRACT_VERSION,
    taxYear: 2024,
    status: 'published',
    effectiveFrom: new Date(from),
    effectiveTo: new Date(to),
    authorityRevision: 'approved-v1',
    authorityDigest: 'sha256:approved',
    sourceLocator: 'irs://publication/2024',
    sourceRevision: 'rev-2024',
    snapshot: snapshotValue,
  };
}

describe('VITA tax-screener authority reader', () => {
  it('rejects cross-tenant authority access', () => {
    expect(() => assertTaxScreenerTenant('tenant-a', 'tenant-b')).toThrow(
      /Tenant-scoped/,
    );
    expect(() => assertTaxScreenerTenant('tenant-a', 'tenant-a')).not.toThrow();
  });

  it('accepts an approved effective snapshot with matching provenance', () => {
    const result = snapshotFromPublicationRow(
      row(snapshot()),
      { taxYear: 2024, asOf: new Date('2025-01-01T00:00:00.000Z') },
    );
    expect(result.taxYear).toBe(2024);
    expect(result.fplBySize[1].evidence.authorityDigest).toBe('sha256:approved');
  });

  it('rejects expired or unpublished rows', () => {
    expect(() =>
      snapshotFromPublicationRow(
        { ...row(snapshot()), status: 'draft' },
        { taxYear: 2024, asOf: new Date('2025-01-01T00:00:00.000Z') },
      ),
    ).toThrow(/not approved/);
    expect(() =>
      snapshotFromPublicationRow(
        row(snapshot()),
        { taxYear: 2024, asOf: new Date('2027-01-01T00:00:00.000Z') },
      ),
    ).toThrow(/not effective/);
  });

  it('rejects provenance that does not match the publication row', () => {
    const mismatched = snapshot();
    mismatched.fplBySize[1].evidence = {
      ...mismatched.fplBySize[1].evidence,
      authorityDigest: 'sha256:other',
    };
    expect(() =>
      snapshotFromPublicationRow(
        row(mismatched),
        { taxYear: 2024, asOf: new Date('2025-01-01T00:00:00.000Z') },
      ),
    ).toThrow(/provenance/);
  });
});