/**
 * Whether T.D. 10064 (the 2026 rule on the refunded part of four credits) is applied.
 *
 * Two lawsuits ask a court to pause the rule. If a court does, set
 * VITA_REFUNDED_CREDIT_RULE=paused and restart. Schedule 3-A then changes no
 * amount and asks no question. Remove the setting, or set in_force, to apply it again.
 */
const SETTING = 'VITA_REFUNDED_CREDIT_RULE';

export function refundedCreditRuleInForce(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const value = environment[SETTING]?.trim() ?? '';
  if (value === '' || value === 'in_force') return true;
  if (value === 'paused') return false;
  throw new Error(`${SETTING} must be in_force or paused.`);
}
