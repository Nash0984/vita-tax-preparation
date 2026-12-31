// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a) },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'x'),
}));
vi.mock('../../source/lib/router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => React.createElement('a', { href: to }, children),
}));

import EFileDashboard from '../../source/pages/EFileDashboard';

const mef = (patch = {}) => ({
  status: 'online',
  resiliencyActive: false,
  lastCheckedAt: '2026-02-01T15:00:00.000Z',
  retryAfter: null,
  queuedCount: 0,
  consecutiveFailures: 0,
  irsTransmissionConfigured: false,
  ...patch,
});
const ret = (id: string, status: string, extra = {}) => ({ id, taxYear: 2025, status, refundAmount: 55000, updatedAt: '2026-02-01T10:00:00Z', ...extra });

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const setup = async (returns: unknown[], status: unknown = mef()) => {
  get.mockImplementation(async (path: string) => {
    if (path === '/api/returns') return { returns };
    if (path === '/api/vita/mef-status') {
      if (status instanceof Error) throw status;
      return status;
    }
    throw new Error(`unexpected ${path}`);
  });
  await act(async () => {
    root.render(React.createElement(EFileDashboard));
  });
};

describe('EFileDashboard page', () => {
  it('counts returns by step and lists them', async () => {
    await setup([ret('a', 'prepared'), ret('b', 'reviewed'), ret('c', 'accepted'), ret('d', 'accepted'), ret('e', 'rejected', { rejectCode: 'R0000-902', rejectReason: 'Duplicate' })]);
    const counts = Array.from(container.querySelectorAll('dl div')).map((d) => `${d.querySelector('dt')!.textContent}:${d.querySelector('dd')!.textContent}`);
    expect(counts).toEqual(['Prepared:1', 'Ready to queue:1', 'Queued:0', 'Sent, waiting for answer:0', 'Accepted:2', 'Rejected:1']);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(container.textContent).toContain('R0000-902: Duplicate');
  });

  it('shows the stored refund, which is in cents, as dollars', async () => {
    await setup([ret('a', 'reviewed', { refundAmount: 492951 })]);
    expect(container.textContent).toContain('$4,929.51');
    expect(container.textContent).not.toContain('$492,951');
  });

  it('says the IRS system was never checked, not a 1970 date, when no check has run', async () => {
    await setup([], mef({ lastCheckedAt: new Date(0).toISOString() }));
    expect(container.textContent).toContain('not been checked');
    expect(container.textContent).not.toContain('1970');
    expect(container.textContent).not.toContain('no problem found');
  });

  it('states that IRS transmission is off', async () => {
    await setup([]);
    expect(container.textContent).toContain('IRS transmission is off');
    expect(container.textContent).toContain('does not prove the IRS accepted a return');
  });

  it('warns when an IRS address is configured and never prints it', async () => {
    await setup([], mef({ irsTransmissionConfigured: true }));
    expect(container.textContent).toContain('An IRS filing address is configured');
    expect(container.textContent).toContain('cannot send returns yet');
  });

  it('shows the outage banner with queued returns and the retry time', async () => {
    await setup([], mef({ status: 'offline', resiliencyActive: true, consecutiveFailures: 3, queuedCount: 2, retryAfter: '2026-02-01T15:05:00.000Z' }));
    expect(container.textContent).toContain('IRS e-file system looks unavailable');
    expect(container.textContent).toContain('3 checks in a row failed');
    expect(container.textContent).toContain('2 returns are waiting');
    expect(container.textContent).toContain('Taxpayers do not need to sign again');
  });

  it('filters by step', async () => {
    await setup([ret('a', 'prepared'), ret('b', 'accepted')]);
    const select = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'accepted');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const rows = Array.from(container.querySelectorAll('tbody tr')).map((r) => r.querySelector('th')!.textContent);
    expect(rows).toEqual(['#b']);
  });

  it('says so when nothing matches', async () => {
    await setup([]);
    expect(container.textContent).toContain('No returns match.');
  });

  it('still shows returns when the IRS status call fails', async () => {
    await setup([ret('a', 'prepared')], new Error('status down'));
    expect(container.textContent).toContain('IRS system status is unavailable');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('shows an error when returns cannot be loaded', async () => {
    get.mockRejectedValue(new Error('No access'));
    await act(async () => {
      root.render(React.createElement(EFileDashboard));
    });
    expect(container.textContent).toContain('No access');
    expect(container.querySelector('table')).toBeNull();
  });

  it('links to the review queue for actions and has no action buttons itself', async () => {
    await setup([ret('a', 'rejected')]);
    expect(container.querySelector('a[href="/quality-review"]')).toBeTruthy();
    expect(container.querySelector('tbody button')).toBeNull();
  });
});
