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

import VitaOnboarding from '../../source/pages/VitaOnboarding';

const future = new Date(Date.now() + 365 * 86400000).toISOString();
const ops = {
  volunteers: [
    { id: 'a', username: 'ready-one', role: 'vita_preparer', active: true },
    { id: 'b', username: 'needs-cert', role: 'vita_quality_reviewer', active: true },
  ],
  certifications: [{ volunteerUserId: 'a', verificationStatus: 'verified', expiresAt: future }],
  assignments: [{ volunteerUserId: 'a', status: 'active' }],
};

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
const render = async () => {
  await act(async () => {
    root.render(React.createElement(VitaOnboarding));
  });
};

describe('VitaOnboarding page', () => {
  it('shows the preparer track and counts ticked steps', async () => {
    get.mockResolvedValue(ops);
    await render();
    expect(container.textContent).toContain('Return preparer');
    expect(container.textContent).toContain('0 of 7');
    const box = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => box.click());
    expect(container.textContent).toContain('1 of 7');
  });

  it('says to use the current IRS revisions and that the checklist is not saved', async () => {
    get.mockResolvedValue(ops);
    await render();
    expect(container.textContent).toContain('Use the current IRS revisions');
    expect(container.textContent).toContain('not saved');
  });

  it('switches track and resets the count for that track', async () => {
    get.mockResolvedValue(ops);
    await render();
    const select = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'quality_reviewer');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('separation of duties');
    expect(container.textContent).toContain('0 of 7');
  });

  it('lists who is ready and what is missing for the others', async () => {
    get.mockResolvedValue(ops);
    await render();
    const rows = Array.from(container.querySelectorAll('tbody tr')).map((r) => r.textContent);
    expect(rows[0]).toContain('ready-one');
    expect(rows[0]).toContain('Ready');
    expect(rows[1]).toContain('needs-cert');
    expect(rows[1]).toContain('Not ready');
    expect(rows[1]).toContain('No certification recorded');
    expect(rows[1]).toContain('No active site assignment');
  });

  it('shows an error and still shows the training track when site records fail', async () => {
    get.mockRejectedValue(new Error('No access'));
    await render();
    expect(container.textContent).toContain('No access');
    expect(container.textContent).toContain('Return preparer');
  });

  it('says so when there are no volunteers', async () => {
    get.mockResolvedValue({ volunteers: [], certifications: [], assignments: [] });
    await render();
    expect(container.textContent).toContain('No volunteers are recorded yet.');
  });
});
