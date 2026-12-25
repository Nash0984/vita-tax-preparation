// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const get = vi.fn();
const post = vi.fn();
const refresh = vi.fn(async () => undefined);
const navigate = vi.fn();
vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code = 'x';
    status = 404;
    fields: Array<{ field: string; message: string }> = [];
  }
  return {
    api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
  };
});
vi.mock('../../source/lib/auth', () => ({ useAuth: () => ({ login: vi.fn(), refresh, user: null, loading: false }) }));
vi.mock('../../source/lib/router', () => ({
  useRouter: () => ({ path: '/login', navigate }),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));

import Login from '../../source/pages/Login';

const personas = [
  { key: 'taxpayer', label: 'Demo taxpayer', role: 'taxpayer' },
  { key: 'spouse', label: 'Demo spouse', role: 'taxpayer' },
  { key: 'preparer', label: 'Demo preparer', role: 'vita_preparer' },
  { key: 'reviewer', label: 'Demo quality reviewer', role: 'vita_quality_reviewer' },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  refresh.mockClear();
  navigate.mockClear();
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
    root.render(React.createElement(HelmetProvider, null, React.createElement(Login)));
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
};
const button = (text: string) => Array.from(container.querySelectorAll('button')).find(b => b.textContent === text) as HTMLButtonElement | undefined;
const click = async (el: Element) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('Practice sign-in on the Login page', () => {
  it('shows one button per persona when the server says the demo is on', async () => {
    get.mockResolvedValue({ enabled: true, personas });
    await render();
    expect(get).toHaveBeenCalledWith('/api/auth/demo/status');
    expect(container.textContent).toContain('Practice sign-in');
    expect(container.textContent).toContain('made-up households');
    expect(button('Sign in as demo taxpayer')).toBeTruthy();
    expect(button('Sign in as demo preparer')).toBeTruthy();
    expect(button('Sign in as demo quality reviewer')).toBeTruthy();
  });

  it.each([
    ['the server answers 404 (the switch is off)', () => get.mockRejectedValue(new Error('Not found'))],
    ['the answer says enabled false', () => get.mockResolvedValue({ enabled: false, personas })],
    ['the answer has no enabled flag', () => get.mockResolvedValue({ personas })],
    ['enabled is the string true', () => get.mockResolvedValue({ enabled: 'true', personas })],
    ['there are no personas', () => get.mockResolvedValue({ enabled: true, personas: [] })],
    ['the personas are not a list', () => get.mockResolvedValue({ enabled: true, personas: 'taxpayer' })],
  ])('shows no practice section when %s', async (_name, arrange) => {
    arrange();
    await render();
    expect(container.textContent).not.toContain('Practice sign-in');
    expect(container.textContent).toContain('Your account');
  });

  it('signs in as the chosen persona, refreshes the session and goes to that role\'s start', async () => {
    get.mockResolvedValue({ enabled: true, personas });
    post.mockResolvedValue({ user: {}, demo: true });
    await render();
    await click(button('Sign in as demo taxpayer')!);
    expect(post).toHaveBeenCalledWith('/api/auth/demo/sign-in', { persona: 'taxpayer' });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenLastCalledWith('/dashboard');
    await click(button('Sign in as demo preparer')!);
    expect(post).toHaveBeenLastCalledWith('/api/auth/demo/sign-in', { persona: 'preparer' });
    expect(navigate).toHaveBeenLastCalledWith('/prepare');
    await click(button('Sign in as demo spouse')!);
    expect(post).toHaveBeenLastCalledWith('/api/auth/demo/sign-in', { persona: 'spouse' });
    expect(navigate).toHaveBeenLastCalledWith('/dashboard');
  });

  it('shows the server message and stays on the page when sign-in fails', async () => {
    get.mockResolvedValue({ enabled: true, personas });
    post.mockRejectedValue(new Error('The database is not available.'));
    await render();
    await click(button('Sign in as demo reviewer'.replace('reviewer', 'quality reviewer'))!);
    expect(container.textContent).toContain('We could not start the practice session');
    expect(container.textContent).toContain('The database is not available.');
    expect(navigate).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
});
