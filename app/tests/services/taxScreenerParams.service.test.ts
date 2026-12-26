import { describe, expect, it } from 'vitest';
import {
  getTaxScreenerParams,
  resolveFpl,
  TAX_SCREENER_PARAMS_CONTRACT_VERSION,
  TaxScreenerAuthorityUnavailableError,
  type PublishedParameter,
  type TaxScreenerAuthoritySnapshot,
} from '../../server/tax/taxScreenerParams.service';

// The sample authority ends 2026-12-31. Without a date the service uses today, so these tests would fail in 2027.
const AS_OF = new Date('2025-01-01T00:00:00.000Z');

const evidence = (): PublishedParameter<never>['evidence'] => ({
  authorityRevision: 'vita-tax-screener-test-1',
  authorityDigest: 'sha256:test',
  sourceLocator: 'test://approved-publication',
  sourceRevision: 'test-revision-1',
  effectiveFrom: '2024-01-01T00:00:00.000Z',
  effectiveTo: '2026-12-31T23:59:59.999Z',
});

const parameter = <T>(value: T): PublishedParameter<T> => ({
  value,
  evidence: evidence(),
});

function authority(): TaxScreenerAuthoritySnapshot {
  return {
    contractVersion: TAX_SCREENER_PARAMS_CONTRACT_VERSION,
    taxYear: 2024,
    fplBySize: {
      1: parameter(15_060),
      2: parameter(20_440),
    },
    fplAdditionalPerson: parameter(5_380),
    eitcRates: {
      0: parameter({ rate: 0.0765, maxCredit: 632 }),
      1: parameter({ rate: 0.34, maxCredit: 4_213 }),
    },
    eitcIncomeLimit: parameter(63_398),
    jurisdictionEitcPctByState: { MD: parameter(0.5) },
  };
}

describe('VITA tax-screener parameter contract', () => {
  it('assembles an evidence-bearing aggregate and resolves larger households', () => {
    const params = getTaxScreenerParams(
      {
        taxYear: 2024,
        jurisdictionCode: 'md',
        asOf: new Date('2025-01-01T00:00:00.000Z'),
      },
      authority(),
    );

    expect(params.jurisdictionEitcPct).toBe(0.5);
    expect(params).not.toHaveProperty('snapGrossPct');
    expect(params).not.toHaveProperty('medicaidAdultPct');
    expect(params).not.toHaveProperty('ohepAnnualAvg');
    expect(params).not.toHaveProperty('ssiMonthlyRate');
    expect(params.evidence.fplBySize[1].authorityDigest).toBe('sha256:test');
    expect(resolveFpl(params, 4)).toBe(31_200);
  });

  it('fails closed when the published authority is unavailable', () => {
    expect(() =>
      getTaxScreenerParams({ taxYear: 2024 }, null),
    ).toThrow(TaxScreenerAuthorityUnavailableError);
  });

  it('rejects authority outside its effective window', () => {
    expect(() =>
      getTaxScreenerParams(
        { taxYear: 2024, asOf: new Date('2023-12-31T23:59:59.000Z') },
        authority(),
      ),
    ).toThrow(/not effective/);
  });

  it('rejects a missing state authority instead of inventing a percentage', () => {
    expect(() =>
      getTaxScreenerParams(
        { taxYear: 2024, jurisdictionCode: 'CA', asOf: AS_OF },
        authority(),
      ),
    ).toThrow(/No VITA state EITC authority/);
  });

  it('rejects unresolved household sizes when the increment is unavailable', () => {
    const params = getTaxScreenerParams({ taxYear: 2024, asOf: AS_OF }, authority());
    expect(() =>
      resolveFpl({ ...params, fplAdditionalPerson: 0 }, 3),
    ).toThrow(/cannot resolve/);
  });
});