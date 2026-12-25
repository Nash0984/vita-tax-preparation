import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  assertNoFtiPersistence,
  findFtiPersistenceViolations,
} from '@/lib/secureStorage';

/**
 * FTI guard tests. In a correctly built app, no client storage is ever used,
 * so the guard must report zero violations. When storage is (wrongly)
 * populated, the guard must catch it.
 */

function makeStore(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('assertNoFtiPersistence', () => {
  it('reports no violations when storage is empty', () => {
    vi.stubGlobal('localStorage', makeStore());
    vi.stubGlobal('sessionStorage', makeStore());
    expect(findFtiPersistenceViolations()).toHaveLength(0);
    expect(() => assertNoFtiPersistence()).not.toThrow();
  });

  it('throws when localStorage contains data', () => {
    vi.stubGlobal('localStorage', makeStore({ ssn: '123-45-6789' }));
    vi.stubGlobal('sessionStorage', makeStore());
    const violations = findFtiPersistenceViolations();
    expect(violations.map((v) => v.api)).toContain('localStorage');
    expect(() => assertNoFtiPersistence()).toThrow(/FTI security violation/);
  });

  it('does not throw when configured to warn only', () => {
    vi.stubGlobal('sessionStorage', makeStore({ token: 'x' }));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      assertNoFtiPersistence({ throwOnViolation: false }),
    ).not.toThrow();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
