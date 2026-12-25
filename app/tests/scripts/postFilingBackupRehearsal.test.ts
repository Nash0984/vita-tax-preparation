import { describe, expect, it } from 'vitest';
import {
  backupAgeHours,
  rehearsalResult,
  runRehearsal,
  validateDisposableTarget,
} from '../../scripts/post-filing-backup-rehearsal';

describe('post-filing backup rehearsal safety and result logic', () => {
  it('refuses non-disposable and production-like targets', () => {
    expect(() => validateDisposableTarget('postgresql://localhost/production')).toThrow();
    expect(() => validateDisposableTarget('postgresql://localhost/vita_disposable_prod')).toThrow();
    expect(validateDisposableTarget('postgresql://localhost/vita_disposable_ci')).toBeTruthy();
  });
  it('computes RPO from backup age and requires both targets for ok', () => {
    const now = new Date('2026-09-17T00:00:00Z');
    expect(backupAgeHours(new Date('2026-09-16T00:00:00Z'), now)).toBe(24);
    const result = rehearsalResult({
      schemaVerified: true,
       tableCounts: { users: 2, federal_tax_returns: 1, post_filing_cases: 2, post_filing_case_events: 3, operational_evidence: 4, audit_logs: 5 },
      backupTimestamp: new Date('2026-09-16T01:00:00Z'),
      startedAt: new Date('2026-09-17T00:00:00Z'),
      finishedAt: new Date('2026-09-17T01:00:00Z'),
    });
    expect(result).toMatchObject({ ok: true, rpoWithinTarget: true, rtoWithinTarget: true });
    expect(result.tables).toEqual([
      { table_name: 'users', count: 2 },
      { table_name: 'federal_tax_returns', count: 1 },
      { table_name: 'post_filing_cases', count: 2 },
      { table_name: 'post_filing_case_events', count: 3 },
      { table_name: 'operational_evidence', count: 4 },
      { table_name: 'audit_logs', count: 5 },
    ]);
  });
  it('supports help without requiring PostgreSQL', async () => {
    await expect(runRehearsal(['--help'])).resolves.toMatchObject({ help: true });
  });
});