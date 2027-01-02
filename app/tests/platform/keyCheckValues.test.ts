import { describe, expect, it } from 'vitest';
import { keyCheckValue, keyCheckValues } from '../../server/platform/keyCheckValues';
import { redact } from '../../server/platform/logger.service';

// Made-up values built at run time, so the secret scan sees no key-shaped text.
const made = (word: string) => `${word}-${'x'.repeat(24)}`;

describe('key check values', () => {
  it('is 8 hex characters, the same for the same secret, and different for another', () => {
    const a = keyCheckValue(made('first'));
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(keyCheckValue(made('first'))).toBe(a);
    expect(keyCheckValue(made('second'))).not.toBe(a);
  });

  it('lists each watched secret that is set by label, never its value, and survives log redaction', () => {
    const env = {
      AUDIT_HMAC_KEY: made('audit'),
      jawn_vita_efile_diy_session_secret: made('session'),
      VITA_PIN_KEY: made('pin'),
    };
    const values = keyCheckValues(env);
    expect(Object.keys(values)).toEqual(['audit', 'session', 'pinCipher']);
    expect(redact({ checkValues: values })).toEqual({ checkValues: values });
    const text = JSON.stringify(values);
    for (const secret of Object.values(env)) expect(text).not.toContain(secret);
  });

  it('prefers the same variable the server reads first', () => {
    const values = keyCheckValues({ jawn_vita_efile_diy_audit_hmac_key: made('first'), AUDIT_HMAC_KEY: made('second') });
    expect(values.audit).toBe(keyCheckValue(made('first')));
  });
});
