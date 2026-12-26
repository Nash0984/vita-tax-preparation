/**
 * Joint PA-40 income, kept separate by spouse.
 *
 * 2025 PA-40 instructions (PA-40 IN), "Joint Income - Joint Returns", read 2026-12-26 (full PDF sha256 e8996504a4302a65055e697ba6301a3e41a411a4802645a5fc5f653f7538c172, checked by the parent session) at
 * https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforindividuals/pit/documents/2025/2025_pa-40in.pdf
 *   "The income and losses of a taxpayer and spouse must be determined separately."
 *   "PA law does not allow spouses to offset income and losses with each other, even when both have activity in
 *   the same income class. 1. If each realizes a net profit, gain, or income, add the net income amounts together
 *   and report that total on the appropriate line. 2. If each realizes a net loss, add the net losses and report
 *   that total on the appropriate line. 3. If one spouse has a net profit, income or gain and the other spouse has
 *   a net loss, report only the net income on the appropriate line. Do not take into account the spouse's loss."
 *
 * Only the three classes that allow a loss (PA-40 lines 4, 5 and 6) need the rule. The other classes have no loss
 * to offset, so their amounts add.
 *
 * Not in the text read: one spouse with a loss and the other with exactly zero. Nothing is offset in that case, so the
 * loss is reported as it is. Joint property is split equally between the spouses (same page).
 */
export function combineSpouseClass(taxpayer: number, spouse: number): number {
  if (taxpayer > 0 && spouse < 0) return taxpayer;
  if (spouse > 0 && taxpayer < 0) return spouse;
  return taxpayer + spouse;
}
