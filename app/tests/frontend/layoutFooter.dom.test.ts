// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('../../source/lib/api', () => ({
  api: { get: async () => ({ enabled: false }) },
  errorMessage: String,
}));
vi.mock('../../source/lib/auth', () => ({
  useAuth: () => ({ user: null, logout: vi.fn(), refresh: vi.fn() }),
  hasRole: () => false,
}));
vi.mock('../../source/lib/router', () => ({
  useRouter: () => ({ path: '/', navigate: vi.fn() }),
  Link: ({ children }: { children: unknown }) => React.createElement('a', null, children as never),
}));
vi.mock('../../source/components/ui-lite', () => ({
  useToast: () => ({}),
  Button: () => null,
}));

import Layout from '../../source/components/Layout';

const container = document.createElement('div');
const root = createRoot(container);
afterEach(() => act(() => root.unmount()));

describe('footer outside demo mode', () => {
  it('says returns cannot be sent yet', async () => {
    await act(async () => root.render(React.createElement(Layout, { children: null })));
    expect(container.querySelector('footer')?.textContent).toContain(
      'VITA Tax Filing cannot send returns to the IRS or a state yet. Do not enter real taxpayer information.',
    );
  });
});
