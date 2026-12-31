import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { validateAgainstSchemaPack } from '../../server/filing/schemaGate';

const dir = fileURLToPath(new URL('../fixtures/schema-pack', import.meta.url));
const pack = { dir, entry: 'main/Return.xsd' };
const emptyDir = mkdtempSync(path.join(tmpdir(), 'empty-pack-'));
const partialDir = mkdtempSync(path.join(tmpdir(), 'partial-pack-'));
cpSync(path.join(dir, 'main'), path.join(partialDir, 'main'), { recursive: true });
afterAll(() => [emptyDir, partialDir].forEach(d => rmSync(d, { recursive: true, force: true })));

const good = '<Return><TaxYr>2026</TaxYr></Return>';

describe('validateAgainstSchemaPack', () => {
  it('accepts a matching document', async () => {
    await expect(validateAgainstSchemaPack(good, pack)).resolves.toEqual({ status: 'valid' });
  });

  it('rejects a value the included file forbids', async () => {
    const result = await validateAgainstSchemaPack('<Return><TaxYr>26</TaxYr></Return>', pack);
    expect(result).toMatchObject({ status: 'invalid', errors: [expect.stringContaining('TaxYr')] });
  });

  it('never calls a partial pack valid', async () => {
    const result = await validateAgainstSchemaPack(good, { ...pack, dir: partialDir });
    expect(result.status).toBe('invalid');
  });

  it.each([undefined, '/nonexistent', emptyDir])('reports no schema pack for %s', async missing => {
    await expect(validateAgainstSchemaPack(good, { ...pack, dir: missing })).resolves.toEqual({ status: 'no_schema_pack' });
  });
});
