// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
const post = vi.fn();
const success = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
}));
vi.mock('../../source/components/ui-lite', async importOriginal => {
  const actual = await importOriginal<typeof import('../../source/components/ui-lite')>();
  return { ...actual, useToast: () => ({ success, error: vi.fn(), info: vi.fn() }) };
});

import RejectNoticePanel, { describeNotice } from '../../source/components/RejectNoticePanel';

const NOW = new Date('2026-12-25T15:00:00Z');

describe('describeNotice', () => {
  it('says when a notice is due', () => {
    expect(describeNotice({ state: 'due', dueAt: '2026-12-25T21:00:00Z' }, NOW)).toMatchObject({ tone: 'warning', text: 'Tell the taxpayer within 6 hours' });
    expect(describeNotice({ state: 'due', dueAt: '2026-12-25T15:30:00Z' }, NOW).text).toBe('Tell the taxpayer within 30 minutes');
  });

  it('says how late an overdue notice is, from the server minutes', () => {
    expect(describeNotice({ state: 'overdue', dueAt: '2026-12-24T12:00:00Z', overdueMinutes: 195 }, NOW)).toMatchObject({ tone: 'danger', text: 'Overdue by 3 hours 15 minutes' });
    expect(describeNotice({ state: 'overdue', dueAt: '2026-12-24T12:00:00Z', overdueMinutes: 1500 }, NOW).text).toBe('Overdue by 1 day 1 hour');
    expect(describeNotice({ state: 'overdue', dueAt: '2026-12-24T12:00:00Z', overdueMinutes: 1 }, NOW).text).toBe('Overdue by 1 minute');
  });

  it('treats a missing due time as overdue', () => {
    expect(describeNotice({ state: 'overdue', dueAt: null, overdueMinutes: null, reason: 'no_due_time' }, NOW)).toMatchObject({ tone: 'danger', text: 'Overdue: no due time is on record' });
  });
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  success.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const render = async () => {
  await act(async () => {
    root.render(React.createElement(RejectNoticePanel, { now: NOW }));
  });
};
const text = () => container.textContent ?? '';
const list = [
  { id: 'r-late', rejectCode: 'R0000-902', rejectReason: 'Duplicate', rejectedAt: '2026-12-24T09:00:00Z', rejectNotice: { state: 'overdue', dueAt: '2026-12-25T09:00:00Z', overdueMinutes: 360 } },
  { id: 'r-soon', rejectCode: 'IND-181', rejectReason: 'Name mismatch', rejectedAt: '2026-12-25T10:00:00Z', rejectNotice: { state: 'due', dueAt: '2026-12-26T10:00:00Z' } },
  { id: 'r-done', rejectCode: null, rejectReason: null, rejectedAt: '2026-12-24T09:00:00Z', rejectNotice: { state: 'advised', dueAt: '2026-12-25T09:00:00Z', advisedAt: '2026-12-24T10:00:00Z' } },
];

describe('RejectNoticePanel', () => {
  it('lists the returns that still need the 24 hour notice, overdue first, and not the ones already told', async () => {
    get.mockResolvedValue({ returns: list });
    await render();
    expect(get).toHaveBeenCalledWith('/api/efile/rejected');
    expect(text()).toContain('Overdue by 6 hours');
    expect(text()).toContain('Tell the taxpayer within 19 hours');
    expect(text()).toContain('R0000-902');
    expect(text()).toContain('Duplicate');
    expect(text()).not.toContain('r-done');
    expect(text().indexOf('r-late')).toBeLessThan(text().indexOf('r-soon'));
  });

  it('records that the taxpayer was told and removes the row', async () => {
    get.mockResolvedValue({ returns: list });
    post.mockResolvedValue({ advisedAt: '2026-12-25T15:00:00Z', rejectNotice: { state: 'advised_late' } });
    await render();
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('The taxpayer was told') && b.closest('li')?.textContent?.includes('r-late')) as HTMLButtonElement;
    await act(async () => button.click());
    expect(post).toHaveBeenCalledWith('/api/efile/r-late/reject-notice-advised');
    expect(text()).not.toContain('r-late');
    expect(text()).toContain('r-soon');
    expect(success).toHaveBeenCalled();
  });

  it('shows the server message and keeps the row when recording fails', async () => {
    get.mockResolvedValue({ returns: list });
    post.mockRejectedValue(new Error('Only a rejected return that has not been marked as advised can take this record'));
    await render();
    const button = container.querySelector('button') as HTMLButtonElement;
    await act(async () => button.click());
    expect(text()).toContain('has not been marked as advised');
    expect(text()).toContain('r-late');
  });

  it('shows nothing when no rejected return needs a notice', async () => {
    get.mockResolvedValue({ returns: [list[2]] });
    await render();
    expect(text()).toBe('');
  });

  it('says so when the list cannot be read', async () => {
    get.mockRejectedValue(new Error('Not allowed.'));
    await render();
    expect(text()).toContain('We could not read the rejection notices');
  });
});

describe('RejectNoticePanel fix steps', () => {
  it('shows a checklist of fix steps for each rejected return', async () => {
    get.mockResolvedValue({ returns: [{ id: 'r-ssn', rejectCode: 'R0000-500', rejectReason: 'SSN mismatch', rejectedAt: '2026-12-25T10:00:00Z', rejectNotice: { state: 'due', dueAt: '2026-12-26T10:00:00Z' } }] });
    await render();
    const items = Array.from(container.querySelectorAll('[data-testid="fix-steps"] li')).map((li) => li.textContent);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.join(' ')).toMatch(/Social Security card/i);
  });
});
