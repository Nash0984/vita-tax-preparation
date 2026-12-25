/** Exact candidate scopes; mapping a key does not certify its policy content. */
export function buildFplScopeCoverage(candidates) {
  const coverage = new Map();
  for (const candidate of candidates) {
    const scope = {
      programCode: candidate.programCode ?? null,
      jurisdictionCode: candidate.jurisdictionCode ?? null,
      category: candidate.parameterKey ?? null,
      unit: 'percent of FPL',
      sourcePeriod: candidate.sourcePeriod ?? null,
      sourceKind: candidate.sourceKind,
    };
    const key = JSON.stringify(scope);
    if (!coverage.has(key)) coverage.set(key, {...scope, sources: []});
    coverage.get(key).sources.push({
      file: candidate.sourceFile,
      line: candidate.line,
      ruleIdentifier: candidate.ruleIdentifier ?? null,
      sourceValue: candidate.percentCandidate,
    });
  }
  return [...coverage.values()];
}
