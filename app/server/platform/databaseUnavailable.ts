/** Classifies database connection failures so they answer 503, not 500. */

/** The database cannot be reached or is not configured. Maps to HTTP 503. */
export class DatabaseUnavailableError extends Error {
  readonly status = 503;
  readonly code = 'DATABASE_UNAVAILABLE';
  readonly expose = false;
  constructor() {
    super('The database is not available.');
    this.name = 'DatabaseUnavailableError';
  }
}

/**
 * Node socket errors and PostgreSQL SQLSTATEs that mean "no usable connection":
 * 57P01 admin shutdown, 57P03 cannot connect now, class 08 connection exception.
 */
const CONNECTION_ERROR_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', '57P01', '57P03']);
const CONNECTION_EXCEPTION_CLASS = '08';
const MAX_CAUSE_DEPTH = 3;

export function isDatabaseUnavailableError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === 'object' && depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (current instanceof DatabaseUnavailableError) return true;
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && (CONNECTION_ERROR_CODES.has(code) || code.startsWith(CONNECTION_EXCEPTION_CLASS))) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
