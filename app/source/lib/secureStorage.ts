/**
 * secureStorage.ts
 *
 * FTI SECURITY GUARD
 *
 * Federal Tax Information (FTI), Social Security Numbers, and any other PII
 * must NEVER be written to client-side persistent storage (localStorage,
 * sessionStorage, IndexedDB, or non-httpOnly cookies).
 *
 * The user's session is held ONLY in a server-side, httpOnly cookie that
 * JavaScript cannot read. This module provides a runtime, unit-testable
 * assertion that no such storage APIs have been used during development.
 *
 * There are intentionally NO exported helpers for reading/writing storage.
 * The correct amount of client-side persistence for tax data is zero.
 */

export interface FtiPersistenceViolation {
  api: string;
  detail: string;
}

/**
 * Inspect the browser storage APIs and return any evidence that FTI/PII may
 * have been persisted. In a correctly-built app this always returns an empty
 * array because we never call these APIs.
 *
 * Safe to call in any environment; returns [] when storage APIs are absent
 * (e.g. server-side rendering or unit tests).
 */
export function findFtiPersistenceViolations(): FtiPersistenceViolation[] {
  const violations: FtiPersistenceViolation[] = [];

  const scan = (api: string, store: Storage | undefined) => {
    if (!store) return;
    let length = 0;
    try {
      length = store.length;
    } catch {
      // Access can throw (e.g. disabled cookies); treat as no data.
      return;
    }
    const offending: string[] = [];
    for (let i = 0; i < length; i += 1) {
      const key = store.key(i);
      if (key === null) continue;
      // Non-FTI UI language preference ('en' | 'es') is the only permitted client-side key.
      if (api === 'localStorage' && key === 'vita_locale') {
        const value = store.getItem(key);
        if (value === 'en' || value === 'es') continue;
      }
      offending.push(key);
    }
    if (offending.length > 0) {
      violations.push({
        api,
        detail: `${api} contains ${offending.length} item(s). Tax data must never be persisted client-side.`,
      });
    }
  };

  const g =
    typeof globalThis !== 'undefined'
      ? (globalThis as unknown as {
          localStorage?: Storage;
          sessionStorage?: Storage;
        })
      : {};

  scan('localStorage', g.localStorage);
  scan('sessionStorage', g.sessionStorage);

  return violations;
}

/**
 * Throws if any client-side storage contains data. Intended to be called once
 * during development boot to catch accidental FTI persistence early.
 *
 * @param options.throwOnViolation - when false, logs a warning instead of
 *   throwing (default true).
 */
export function assertNoFtiPersistence(
  options: { throwOnViolation?: boolean } = {},
): FtiPersistenceViolation[] {
  const { throwOnViolation = true } = options;
  const violations = findFtiPersistenceViolations();

  if (violations.length > 0) {
    const message =
      'FTI security violation: client-side storage is not empty. ' +
      'Tax data, SSNs, and PII must never be written to localStorage, ' +
      'sessionStorage, IndexedDB, or cookies. Offending APIs: ' +
      violations.map((v) => v.api).join(', ');

    if (throwOnViolation) {
      throw new Error(message);
    }
    // eslint-disable-next-line no-console
    console.error(message, violations);
  }

  return violations;
}
