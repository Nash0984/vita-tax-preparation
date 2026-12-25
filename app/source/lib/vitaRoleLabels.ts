export const VITA_ASSIGNMENT_ROLE_OPTIONS = [
  { value: 'vita_preparer', label: 'VITA Certified Preparer' },
  { value: 'vita_quality_reviewer', label: 'VITA Quality Reviewer' },
  { value: 'vita_site_coordinator', label: 'VITA Site Coordinator' },
] as const;

export function getVitaRoleDisplayName(role: string): string {
  const knownRole = VITA_ASSIGNMENT_ROLE_OPTIONS.find(
    (option) => option.value === role,
  );
  return knownRole?.label ?? `Unrecognized VITA role (${role})`;
}