/**
 * Filters for the quality review queue. Each filter names the return statuses it
 * keeps, in the words a volunteer uses for the next step.
 */
export interface QueueFilter {
  id: string;
  label: string;
  statuses: readonly string[] | null;
}

export const QUEUE_FILTERS: readonly QueueFilter[] = [
  { id: 'all', label: 'All', statuses: null },
  { id: 'review', label: 'Needs review', statuses: ['prepared'] },
  { id: 'ready', label: 'Ready to sign or queue', statuses: ['reviewed', 'signed'] },
  { id: 'rejected', label: 'Rejected', statuses: ['rejected'] },
  { id: 'sent', label: 'Sent or accepted', statuses: ['transmitted', 'accepted'] },
];

export function matchesFilter(status: string | undefined, filter: QueueFilter): boolean {
  return filter.statuses === null || filter.statuses.includes(status ?? '');
}

export function countByFilter(
  returns: readonly { status?: string }[],
): Record<string, number> {
  return Object.fromEntries(
    QUEUE_FILTERS.map((f) => [f.id, returns.filter((r) => matchesFilter(r.status, f)).length]),
  );
}
