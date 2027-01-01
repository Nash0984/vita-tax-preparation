/**
 * Short check values for the secrets the server reads at startup, so two
 * deployments can be compared without anyone reading a secret.
 *
 * A check value is the first 8 hex characters of HMAC-SHA-256 keyed with the
 * secret over a fixed label. It changes when the secret changes and gives away
 * nothing usable about it, the same idea as a key check value in key management.
 * If a value differs between two deployments, the secret changed: sealed bank
 * numbers, audit records or PINs written before then no longer open or verify.
 */
import crypto from 'node:crypto';

const LABEL = 'vita-key-check-value-v1';

/** The secrets to watch, in the order the server prefers them. */
// Labels avoid words the logger redacts (secret, pin, ssn), so the values reach the log.
export const WATCHED_SECRETS: ReadonlyArray<{ label: string; variables: readonly string[] }> = [
  { label: 'audit', variables: ['jawn_vita_efile_diy_audit_hmac_key', 'AUDIT_HMAC_KEY'] },
  { label: 'session', variables: ['jawn_vita_efile_diy_session_secret', 'SESSION_SECRET'] },
  { label: 'pinCipher', variables: ['VITA_PIN_KEY'] },
  { label: 'lookupIndex', variables: ['VITA_SSN_INDEX_KEY'] },
];

export function keyCheckValue(secret: string): string {
  return crypto.createHmac('sha256', secret).update(LABEL, 'utf8').digest('hex').slice(0, 8);
}

/** Label and check value for each watched secret that is set, from the variable the server reads first. Never the secret itself. */
export function keyCheckValues(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const result: Record<string, string> = {};
  for (const { label, variables } of WATCHED_SECRETS) {
    const name = variables.find((variable) => Boolean(env[variable]));
    if (name) result[label] = keyCheckValue(env[name]!);
  }
  return result;
}
