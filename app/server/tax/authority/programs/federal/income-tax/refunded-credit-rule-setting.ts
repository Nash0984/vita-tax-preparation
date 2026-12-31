/**
 * Whether T.D. 10064 (91 FR 85190, published Dec. 23, 2026; effective Feb. 22,
 * 2027) — the 2026 rule on the refunded part of four credits — is applied.
 *
 * Defaults to paused (`false`) when `VITA_REFUNDED_CREDIT_RULE` is unset,
 * pending the Feb. 22, 2027 effective date and ongoing challenges (*CTR v. IRS*,
 * *CEOC v. IRS*). Set `VITA_REFUNDED_CREDIT_RULE=in_force` to apply it, or
 * `VITA_REFUNDED_CREDIT_RULE=paused` to keep it paused.
 */
const SETTING = 'VITA_REFUNDED_CREDIT_RULE';

export function refundedCreditRuleInForce(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const value = environment[SETTING]?.trim() ?? '';
  if (value === '' || value === 'paused') return false;
  if (value === 'in_force') return true;
  throw new Error(`${SETTING} must be in_force or paused.`);
}
