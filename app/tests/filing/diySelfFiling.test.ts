import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isDiyReturn } from '../../server/filing/diySelfFiling.service';
import { createPinCipher } from '../../server/vita/ceremony/pinCipher';
import { toIntakePayload, EMPTY_ANSWERS } from '../../shared/intakeInterview';
import type { FederalTaxReturn } from '@shared/schema';

describe('DIY self-filing mode and Self-Select PIN crypto', () => {
  it('emits filingMode=diy only when selected in intake interview payload', () => {
    const vitaPayload = toIntakePayload({ ...EMPTY_ANSWERS, firstName: 'Pat', lastName: 'Filer' });
    expect(vitaPayload.filingMode).toBeUndefined();

    const diyPayload = toIntakePayload({
      ...EMPTY_ANSWERS,
      firstName: 'Pat',
      lastName: 'Filer',
      filingMode: 'diy',
    });
    expect(diyPayload.filingMode).toBe('diy');
  });

  it('classifies only explicit filingMode=diy returns as DIY', () => {
    expect(isDiyReturn({ form1040Data: { filingMode: 'diy' } } as unknown as FederalTaxReturn)).toBe(true);
    expect(isDiyReturn({ form1040Data: { filingMode: 'vita' } } as unknown as FederalTaxReturn)).toBe(false);
    expect(isDiyReturn({ form1040Data: {} } as unknown as FederalTaxReturn)).toBe(false);
    expect(isDiyReturn({ form1040Data: null } as unknown as FederalTaxReturn)).toBe(false);
  });

  it('encrypts a 5-digit Self-Select PIN into an AES-256-GCM envelope without plaintext storage', () => {
    const keyBytes = crypto.randomBytes(32);
    const cipher = createPinCipher({
      currentKeyId: 'test-key-1',
      getKey: (id) => (id === 'test-key-1' ? keyBytes : null),
    });
    const envelope = cipher.encrypt('54321');
    expect(JSON.stringify(envelope)).not.toContain('54321');
    expect(cipher.decrypt(envelope)).toBe('54321');
    const wrongCipher = createPinCipher({
      currentKeyId: 'other-key',
      getKey: () => crypto.randomBytes(32),
    });
    expect(wrongCipher.decrypt(envelope)).toBeNull();
  });
});
