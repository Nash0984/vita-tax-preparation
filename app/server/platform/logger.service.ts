/**
 * Structured JSON logger with MANDATORY FTI (Federal Tax Information) redaction.
 *
 * All server logging MUST go through this module. Before anything is written to
 * stdout/stderr:
 *   1. Values whose KEY matches sensitive patterns are replaced with "[REDACTED]".
 *   2. SSN-like patterns anywhere in a string are masked.
 *   3. Bound values of failed queries are removed: Errors are rebuilt from
 *      their own query field, and strings are cut at the params marker.
 *
 * This is defense-in-depth: even if a caller accidentally passes FTI in a log
 * payload, it will not be emitted.
 */

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEY_RE =
  /ssn|social|ein|itin|dob|date_?of_?birth|birth_?date|bank_?account|account_?number|depositor_?account|routing|address|first_?name|last_?name|typed_?name|email|phone|wages|agi|income|password|passphrase|secret|token|cookie|authorization|ero_?pin|(^|_)pin($|_)|signature|form1040_?xml|(^|_)xml($|_)/i;

// Social Security number: 9 digits, or 3-2-4 groups split by dash, space or dot.
// Same pattern as jawn-iee's PiiMaskingUtils SSN_PATTERN.
// Matches "078-05-1120", "078 05 1120", "078.05.1120" and "078051120"; rejects "2025" and "410 555 1234".
// https://regex101.com/?flavor=javascript&regex=%5Cb%5Cd%7B3%7D%5B-%5Cs.%5D%3F%5Cd%7B2%7D%5B-%5Cs.%5D%3F%5Cd%7B4%7D%5Cb&flags=gm&testString=078-05-1120%0A078%2005%201120%0A078.05.1120%0A078051120%0A2025%0A410%20555%201234
const SSN_RE = /\b\d{3}[-\s.]?\d{2}[-\s.]?\d{4}\b/g;

const REDACTED = '[REDACTED]';
const MASKED_SSN = '[REDACTED-SSN]';

// drizzle-orm 0.45 DrizzleQueryError keeps the SQL text in `query` and every
// bound value in `params`, and builds its message (and so its stack header) as
// "Failed query: <query>\nparams: <params>". Bound values can hold names,
// addresses and tax data under no key this logger can see.
const QUERY_PARAMS_MARKER = '\nparams: ';
const REDACTED_PARAMS = `${QUERY_PARAMS_MARKER}[REDACTED]`;

interface QueryError extends Error {
  query: string;
  params: unknown;
}

function isQueryError(value: Error): value is QueryError {
  return (
    typeof (value as Partial<QueryError>).query === 'string' &&
    'params' in value
  );
}

// A string that carries a failed-query message loses everything from the
// first params marker to its end. No bound value is pattern-matched: a value
// that contains a newline, a stack-frame line or the marker itself is cut with
// the rest. Stack frames after the values are cut too, which over-redacts.
function removeQueryParams(value: string): string {
  const index = value.indexOf(QUERY_PARAMS_MARKER);
  return index === -1 ? value : value.slice(0, index) + REDACTED_PARAMS;
}

function maskStrings(value: string): string {
  return removeQueryParams(value).replace(SSN_RE, MASKED_SSN);
}

export interface RedactedError {
  name: string;
  message: string;
  stack: string | undefined;
}

/**
 * Redact an Error from its own fields. A failed query's message is rebuilt
 * from its SQL text alone, and its stack keeps the frames that follow the
 * original header, found by exact length, so bound values are never parsed.
 */
export function redactError(value: Error): RedactedError {
  if (!isQueryError(value)) {
    return {
      name: value.name,
      message: maskStrings(value.message),
      stack: value.stack ? maskStrings(value.stack) : undefined,
    };
  }
  const message = `Failed query: ${value.query}${REDACTED_PARAMS}`;
  const header = `${value.name}: ${value.message}`;
  let stack: string | undefined;
  if (value.stack?.startsWith(header)) {
    stack = `${value.name}: ${message}${value.stack.slice(header.length)}`;
  } else if (value.stack) {
    stack = removeQueryParams(value.stack);
  }
  return {
    name: value.name,
    message: maskStrings(message),
    stack: stack === undefined ? undefined : stack.replace(SSN_RE, MASKED_SSN),
  };
}

/**
 * Recursively redact a value. Keys matching SENSITIVE_KEY_RE have their values
 * replaced entirely; all remaining strings are scanned for SSN-like patterns.
 */
export function redact(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || typeof value !== 'object') return redactScalar(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return redactError(value);
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return '[REDACTED-BINARY]';
  return redactObject(value, seen);
}

/** Strings are masked; null, undefined, numbers and booleans pass through. */
function redactScalar(value: unknown): unknown {
  if (typeof value === 'string') return maskStrings(value);
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return String(value);
}

/** Redact an array or plain object, guarding against reference cycles. */
function redactObject(value: object, seen: WeakSet<object>): unknown {
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, seen));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY_RE.test(key) ? REDACTED : redact(v, seen);
  }
  return out;
}

function safeStringify(obj: unknown): string {
  try {
    return JSON.stringify(obj);
  } catch {
    return JSON.stringify({ error: 'unserializable log payload' });
  }
}

function emit(
  level: LogLevel,
  name: string | undefined,
  message: string,
  meta?: unknown,
): void {
  const record: Record<string, unknown> = {
    level,
    time: new Date().toISOString(),
    message: maskStrings(message),
  };
  if (name) record.logger = name;
  if (meta !== undefined) record.meta = redact(meta);

  const line = safeStringify(record);
  if (level === 'error') {
    process.stderr.write(line + '\n');
  } else {
    process.stdout.write(line + '\n');
  }
}

export interface Logger {
  debug(message: string, meta?: unknown): void;
  info(message: string, meta?: unknown): void;
  warn(message: string, meta?: unknown): void;
  error(message: string, meta?: unknown): void;
  child(name: string): Logger;
}

export function createLogger(name?: string): Logger {
  return {
    debug: (m, meta) => emit('debug', name, m, meta),
    info: (m, meta) => emit('info', name, m, meta),
    warn: (m, meta) => emit('warn', name, m, meta),
    error: (m, meta) => emit('error', name, m, meta),
    child: (childName: string) =>
      createLogger(name ? `${name}:${childName}` : childName),
  };
}

export const logger = createLogger('vita');

export default logger;
