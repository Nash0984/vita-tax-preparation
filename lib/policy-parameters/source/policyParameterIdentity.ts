/** Normalize logical policy identifiers, never policy text or credentials. */
export function normalizePolicyIdentifier(identifier: string): string {
  return identifier.trim().toLowerCase();
}

export type PolicyJurisdictionAliases = Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
>;

export function findPolicyJurisdictionAliases(
  aliases: PolicyJurisdictionAliases,
  key: string,
  sourceJurisdiction: string,
): {targets: readonly string[]; conflicting: boolean} {
  const scopes = Object.entries(aliases)
    .filter(
      ([candidate]) =>
        normalizePolicyIdentifier(candidate) === normalizePolicyIdentifier(key),
    )
    .flatMap(([, jurisdictions]) => Object.entries(jurisdictions))
    .filter(
      ([jurisdiction]) =>
        normalizePolicyIdentifier(jurisdiction) ===
        normalizePolicyIdentifier(sourceJurisdiction),
    )
    .map(([, targets]) =>
      [...new Set(targets.map(normalizePolicyIdentifier))].sort(),
    );
  const targets = scopes[0] ?? [];
  return {
    targets,
    conflicting: scopes.some(
      scope => JSON.stringify(scope) !== JSON.stringify(targets),
    ),
  };
}
