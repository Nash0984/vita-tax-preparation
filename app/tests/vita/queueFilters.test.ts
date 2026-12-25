import { describe, expect, it } from 'vitest';
import { QUEUE_FILTERS, countByFilter, matchesFilter } from '../../source/lib/queueFilters';

const filter = (id: string) => QUEUE_FILTERS.find((f) => f.id === id)!;
const sample = [
  { status: 'prepared' },
  { status: 'reviewed' },
  { status: 'signed' },
  { status: 'rejected' },
  { status: 'transmitted' },
  { status: 'accepted' },
  { status: undefined },
  { status: 'something_new' },
];

describe('queue filters', () => {
  it('has unique ids and starts with All', () => {
    expect(new Set(QUEUE_FILTERS.map((f) => f.id)).size).toBe(QUEUE_FILTERS.length);
    expect(QUEUE_FILTERS[0]?.id).toBe('all');
  });

  it('keeps each status in the filter that names it', () => {
    expect(sample.filter((r) => matchesFilter(r.status, filter('review')))).toEqual([{ status: 'prepared' }]);
    expect(sample.filter((r) => matchesFilter(r.status, filter('ready'))).map((r) => r.status)).toEqual(['reviewed', 'signed']);
    expect(sample.filter((r) => matchesFilter(r.status, filter('rejected'))).map((r) => r.status)).toEqual(['rejected']);
    expect(sample.filter((r) => matchesFilter(r.status, filter('sent'))).map((r) => r.status)).toEqual(['transmitted', 'accepted']);
  });

  it('shows every return under All, including unknown and missing statuses', () => {
    expect(sample.every((r) => matchesFilter(r.status, filter('all')))).toBe(true);
  });

  it('counts per filter', () => {
    expect(countByFilter(sample)).toEqual({ all: 8, review: 1, ready: 2, rejected: 1, sent: 2 });
    expect(countByFilter([])).toEqual({ all: 0, review: 0, ready: 0, rejected: 0, sent: 0 });
  });
});
