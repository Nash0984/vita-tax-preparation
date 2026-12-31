// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const apiRequest = vi.fn();
vi.mock('../../source/lib/api', () => ({
  apiRequest: (...a: unknown[]) => apiRequest(...a),
  errorMessage: (e: Error) => e.message,
}));
vi.mock('../../source/lib/usePasswordPolicy', () => ({ usePasswordPolicy: () => ({ policy: { minimumLength: 14, maximumLength: 128 } }) }));
vi.mock('../../source/lib/router', () => ({
  useRouter: () => ({ path: '/join', navigate: vi.fn() }),
  Link: ({ children }: { children: unknown }) => React.createElement('a', null, children as never),
}));

import InviteAccounts from '../../source/pages/InviteAccounts';
import JoinWithInvitation from '../../source/pages/JoinWithInvitation';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  apiRequest.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = async (page: () => React.ReactElement) => {
  await act(async () => root.render(React.createElement(HelmetProvider, null, React.createElement(page))));
};
const type = async (name: string, value: string) => {
  const field = container.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
};
const submit = () => act(async () => {
  container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
});

describe('InviteAccounts', () => {
  it('creates an invitation and shows it once', async () => {
    apiRequest.mockResolvedValue({ invitation: { invitation: 'vita_acct_abc', expiresAt: '2027-01-01T12:00:00.000Z' } });
    await render(InviteAccounts);
    await type('username', 'val.preparer');
    await type('role', 'vita_preparer');
    await submit();
    expect(apiRequest).toHaveBeenCalledWith('/api/auth/authority/account-invitations', {
      method: 'POST', body: { username: 'val.preparer', role: 'vita_preparer' },
    });
    expect(container.textContent).toContain('vita_acct_abc');
    expect(container.textContent).toContain('val.preparer');
  });
});

describe('JoinWithInvitation', () => {
  it('activates the account and says to sign in', async () => {
    apiRequest.mockResolvedValue({ user: { username: 'val.preparer' }, passkeyRequired: true });
    await render(JoinWithInvitation);
    await type('invitation', ' vita_acct_abc ');
    await type('password', 'Valid-Long-Enough-Password-2026!');
    await submit();
    expect(apiRequest).toHaveBeenCalledWith('/api/auth/account-invitations/activate', {
      method: 'POST', body: { invitation: 'vita_acct_abc', password: 'Valid-Long-Enough-Password-2026!' },
    });
    expect(container.textContent).toContain('val.preparer');
    expect(container.textContent).toContain('passkey');
  });

  it('shows why activation failed', async () => {
    apiRequest.mockRejectedValue(new Error('Invitation is invalid or expired'));
    await render(JoinWithInvitation);
    await type('invitation', 'vita_acct_old');
    await type('password', 'Valid-Long-Enough-Password-2026!');
    await submit();
    expect(container.textContent).toContain('Invitation is invalid or expired');
  });
});
