import { describe, expect, it } from 'vitest';
import { signCapability, verifyCapability } from './capability.js';
import { normalizeFilename } from './filename.js';
import { validateContent } from './validation.js';

describe('document security primitives', () => {
  it('normalizes path-like filenames', () => {
    expect(normalizeFilename('../résumé?.pdf')).toBe('résumé_.pdf');
  });

  it('signs and verifies an expiring capability', () => {
    const payload = { subject: 'user', action: 'read', resource: 'doc',
      nonce: 'n', issuedAt: 10, expiresAt: 20 };
    expect(verifyCapability(signCapability(payload, 'secret'), 'secret', 15)).toEqual(payload);
    expect(() => verifyCapability(signCapability(payload, 'secret'), 'wrong', 15)).toThrow();
  });

  it('rejects mismatched content', () => {
    expect(() => validateContent(new Uint8Array([1, 2, 3]), 'image/png')).toThrow();
    expect(() => validateContent(new TextEncoder().encode('hello'), 'text/plain')).toThrow();
    validateContent(new TextEncoder().encode('hello'), 'text/plain', { allowPlainText: true });
  });
});