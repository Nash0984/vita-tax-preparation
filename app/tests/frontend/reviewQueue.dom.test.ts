// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
const post = vi.fn();
vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code: string;
    status: number;
    fields: Array<{ field: string; message: string }> = [];
    constructor(message: string, code: string, status: number) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }
  return {
    api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'x'),
  };
});
let currentUser: { role: string; username: string } | null = null;
vi.mock('../../source/lib/auth', () => ({
  useAuth: () => ({ user: currentUser, loading: false }),
  hasRole: (user: { role?: string } | null, roles: string[]) => Boolean(user?.role && roles.includes(user.role)),
}));
vi.mock('react-helmet-async', () => ({ Helmet: () => null }));
vi.mock('../../source/lib/router', () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));

import ReviewQueue from '../../source/pages/ReviewQueue';
import { ToastProvider } from '../../source/components/ui-lite';
import { ApiError } from '../../source/lib/api';

const mefOff = {
  status: 'offline',
  resiliencyActive: false,
  lastCheckedAt: '2026-12-25T12:00:00Z',
  retryAfter: null,
  queuedCount: 0,
  consecutiveFailures: 0,
  irsTransmissionConfigured: false,
};
const returns = [
  { id: 'r1', status: 'prepared', taxYear: 2025 },
  { id: 'r2', status: 'reviewed', taxYear: 2025 },
  { id: 'r3', status: 'rejected', taxYear: 2025, rejectCode: 'R0001', rejectReason: 'Name mismatch' },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  currentUser = { role: 'vita_quality_reviewer', username: 'rev' };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const text = () => container.textContent ?? '';
const button = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(name)) as HTMLButtonElement;
const render = async () => {
  await act(async () => {
    root.render(React.createElement(ToastProvider, null, React.createElement(ReviewQueue)));
  });
};
const serve = (list: unknown, mef: unknown = mefOff) =>
  get.mockImplementation(async (url: string) => {
    if (url === '/api/returns') {
      if (list instanceof Error) throw list;
      return { returns: list };
    }
    if (url === '/api/vita/mef-status') {
      if (mef instanceof Error) throw mef;
      return mef;
    }
    throw new Error(`unexpected ${url}`);
  });

describe('ReviewQueue page', () => {
  it('refuses a taxpayer without loading anything', async () => {
    currentUser = { role: 'taxpayer', username: 't' };
    serve(returns);
    await render();
    expect(text()).toContain('You do not have access to this page');
    expect(get).not.toHaveBeenCalled();
  });

  it('says IRS transmission is off and does not promise a send to the IRS', async () => {
    serve(returns);
    await render();
    expect(text()).toContain('IRS transmission is off');
    expect(text()).not.toMatch(/queued for e-file to the IRS/i);
    expect(text()).toContain('Queue for e-file');
  });

  it('shows filters with counts and narrows the list', async () => {
    serve(returns);
    await render();
    expect(text()).toContain('All (3)');
    expect(text()).toContain('Rejected (1)');
    expect(text()).toContain('Showing 3 of 3.');
    await act(async () => button('Rejected').click());
    expect(button('Rejected').getAttribute('aria-pressed')).toBe('true');
    expect(button('All').getAttribute('aria-pressed')).toBe('false');
    expect(text()).toContain('Showing 1 of 3.');
    expect(text()).toContain('Return #r3');
    expect(text()).not.toContain('Return #r1');
    expect(text()).toContain('R0001: Name mismatch');
  });

  it('says so when a filter has no returns', async () => {
    serve([{ id: 'r1', status: 'prepared' }]);
    await render();
    await act(async () => button('Rejected').click());
    expect(text()).toContain('No returns in this view');
    expect(text()).toContain('Showing 0 of 1.');
  });

  it('shows a plain empty state with no filters when the queue is empty', async () => {
    serve([]);
    await render();
    expect(text()).toContain('Nothing in the queue');
    expect(button('Rejected')).toBeUndefined();
  });

  it('shows an error when the queue cannot be loaded', async () => {
    serve(new Error('The server is busy.'));
    await render();
    expect(text()).toContain('We could not load the queue');
    expect(text()).toContain('The server is busy.');
  });

  it('warns when the IRS status cannot be read, keeps the queue and allows a retry', async () => {
    serve(returns, new Error('Status unavailable.'));
    await render();
    expect(text()).toContain('We could not check the IRS status');
    expect(text()).toContain('Do not assume returns can be sent');
    expect(text()).toContain('Return #r2');
    serve(returns, mefOff);
    await act(async () => button('Check again').click());
    expect(text()).not.toContain('We could not check the IRS status');
    expect(text()).toContain('IRS transmission is off');
  });

  it('links each return to its Form 8879 page, for the signatures and the ERO PIN', async () => {
    serve(returns);
    await render();
    const link = container.querySelector('a[href="#/form8879/r2"]');
    expect(link?.textContent).toContain('Form 8879');
  });

  it('keeps a separation-of-duties refusal on the page', async () => {
    serve(returns);
    post.mockRejectedValue(new ApiError('Forbidden', 'SOD_VIOLATION', 403));
    await render();
    await act(async () => button('Queue for e-file').click());
    expect(post).toHaveBeenCalledWith('/api/efile/r2/submit');
    expect(text()).toContain('That action did not work');
    expect(text()).toContain('you cannot review or transmit a return you prepared');
  });

  it('explains that nothing was sent when IRS transmission is off, without calling it a failure', async () => {
    serve(returns);
    post.mockRejectedValue(new ApiError('IRS transmission is off in this build. The return is signed and ready. Nothing was sent.', 'IRS_TRANSMISSION_OFF', 422));
    await render();
    await act(async () => button('Queue for e-file').click());
    expect(text()).toContain('Nothing was sent');
    expect(text()).toContain('The return is signed and ready');
    expect(text()).not.toContain('That action did not work');
  });

  it('shows the stored refund, in cents, as dollars', async () => {
    serve([{ id: 'r9', status: 'reviewed', taxYear: 2025, refundAmount: 492951 }]);
    await render();
    expect(text()).toContain('$4,929.51');
  });

  it('shows another failure message as it came', async () => {
    serve(returns);
    post.mockRejectedValue(new Error('Return changed. Reload and try again.'));
    await render();
    await act(async () => button('Queue for e-file').click());
    expect(text()).toContain('Return changed. Reload and try again.');
  });
});

describe('correction note personal details', () => {
  it('refuses a taxpayer ID in the correction note and sends nothing', async () => {
    currentUser = { role: 'vita_preparer', username: 'prep' };
    serve([{ id: 'r3', status: 'rejected', taxYear: 2025 }]);
    await render();
    await act(async () => button('Send a correction').click());
    const box = document.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'SSN was 900-70-1234');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Send correction').click());
    expect(post).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Remove Social Security numbers');
  });
});

