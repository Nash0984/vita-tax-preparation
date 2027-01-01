import { describe, expect, it } from 'vitest';
import { keyCheckValue, keyCheckValues } from '../../server/platform/keyCheckValues';
import { redact } from '../../server/platform/logger.service';

describe('key check values', () => {
  it('is 8 hex characters, the same for the same secret, and different for another', () => {
    const a = keyCheckValue('first-secret-value-0123456789abcdef');
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(keyCheckValue('first-secret-value-0123456789abcdef')).toBe(a);
    expect(keyCheckValue('second-secret-value-0123456789abcdef')).not.toBe(a);
  });

  it('lists each watched secret that is set by label, never its value, and survives log redaction', () => {
    const env = {
      AUDIT_HMAC_KEY: 'audit-secret-0123456789abcdef',
      jawn_vita_efile_diy_session_secret: 'session-secret-0123456789abcdef',
      VITA_PIN_KEY: 'pin-secret-0123456789abcdef',
    };
    const values = keyCheckValues(env);
    expect(Object.keys(values)).toEqual(['audit', 'session', 'pinCipher']);
    expect(redact({ checkValues: values })).toEqual({ checkValues: values });
    const text = JSON.stringify(values);
    for (const secret of Object.values(env)) expect(text).not.toContain(secret);
  });

  it('prefers the same variable the server reads first', () => {
    const values = keyCheckValues({ jawn_vita_efile_diy_audit_hmac_key: 'a-0123456789abcdef', AUDIT_HMAC_KEY: 'b-0123456789abcdef' });
    expect(values.audit).toBe(keyCheckValue('a-0123456789abcdef'));
  });
});
