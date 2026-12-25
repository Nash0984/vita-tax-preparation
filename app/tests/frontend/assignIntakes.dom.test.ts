// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const get = vi.fn();
const post = vi.fn();
const success = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
}));
vi.mock('../../source/lib/router', () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));
vi.mock('../../source/components/ui-lite', async importOriginal => {
  const actual = await importOriginal<typeof import('../../source/components/ui-lite')>();
  return { ...actual, useToast: () => ({ success, error: vi.fn(), info: vi.fn() }) };
});

import AssignIntakes from '../../source/pages/AssignIntakes';

const rows = [
  { id: 'in-1', primaryFirstName: 'Pat', primaryLastName: 'Practice-Single', taxYear: 2025, state: 'PA', assignedVolunteerId: null, returnId: null },
  { id: 'in-2', primaryFirstName: 'Jordan', primaryLastName: 'Practice-Family', taxYear: 2025, state: 'OH', assignedVolunteerId: 'v-1', returnId: null },
  { id: 'in-3', primaryFirstName: 'Casey', primaryLastName: 'Practice-Parent', taxYear: 2025, state: 'VA', assignedVolunteerId: 'v-1', returnId: 'ret-3' },
];
const volunteers = [
  { id: 'v-1', username: 'demo.preparer', qualified: true },
  { id: 'v-2', username: 'lapsed.preparer', qualified: false },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  success.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  get.mockImplementation(async (path: string) => {
    if (path === '/api/intake/queue') return { sessions: rows };
    if (path === '/api/intake/volunteers') return { volunteers };
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const render = async () => {
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, React.createElement(AssignIntakes)));
  });
};
const text = () => container.textContent ?? '';
const rowFor = (name: string) => Array.from(container.querySelectorAll('tbody tr')).find(tr => tr.textContent?.includes(name)) as HTMLElement;

describe('AssignIntakes', () => {
  it('lists each household with its preparer, and leaves started returns alone', async () => {
    await render();
    expect(rowFor('Pat').textContent).toContain('Not assigned');
    expect(rowFor('Jordan').textContent).toContain('demo.preparer');
    expect(rowFor('Casey').textContent).toContain('demo.preparer');
    expect(rowFor('Casey').textContent).toContain('Return started');
    expect(rowFor('Casey').querySelector('select')).toBeNull();
    expect(rowFor('Pat').querySelector('select')).not.toBeNull();
  });

  it('offers only qualified preparers, and names the one with a lapsed certification', async () => {
    await render();
    const options = Array.from(rowFor('Pat').querySelectorAll('option')).map(o => ({ text: o.textContent, disabled: o.disabled }));
    expect(options).toEqual([
      { text: 'Choose a preparer', disabled: false },
      { text: 'demo.preparer', disabled: false },
      { text: 'lapsed.preparer (certification not current)', disabled: true },
    ]);
  });

  it('assigns the chosen preparer and shows the new assignment', async () => {
    post.mockResolvedValue({ intake: { id: 'in-1', assignedVolunteerId: 'v-1' } });
    await render();
    const row = rowFor('Pat');
    const select = row.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = 'v-1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const button = Array.from(row.querySelectorAll('button')).find(b => b.textContent?.includes('Assign')) as HTMLButtonElement;
    await act(async () => button.click());
    expect(post).toHaveBeenCalledWith('/api/intake/in-1/assign', { volunteerUserId: 'v-1' });
    expect(rowFor('Pat').textContent).toContain('demo.preparer');
    expect(success).toHaveBeenCalled();
  });

  it('takes an intake back', async () => {
    post.mockResolvedValue({ intake: { id: 'in-2', assignedVolunteerId: null } });
    await render();
    const button = Array.from(rowFor('Jordan').querySelectorAll('button')).find(b => b.textContent?.includes('Take back')) as HTMLButtonElement;
    await act(async () => button.click());
    expect(post).toHaveBeenCalledWith('/api/intake/in-2/assign', { volunteerUserId: null });
    expect(rowFor('Jordan').textContent).toContain('Not assigned');
  });

  it('shows the server message when an assignment is refused, and keeps the old assignment', async () => {
    post.mockRejectedValue(new Error('Choose an active preparer with a current certification at this site.'));
    await render();
    const row = rowFor('Pat');
    const select = row.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = 'v-1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => (Array.from(row.querySelectorAll('button')).find(b => b.textContent?.includes('Assign')) as HTMLButtonElement).click());
    expect(text()).toContain('Choose an active preparer with a current certification');
    expect(rowFor('Pat').textContent).toContain('Not assigned');
  });

  it('says so when the lists cannot be loaded', async () => {
    get.mockRejectedValue(new Error('Not allowed.'));
    await render();
    expect(text()).toContain('We could not load the intakes');
  });
});
