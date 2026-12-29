// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
const { FakeApiError } = vi.hoisted(() => ({
  FakeApiError: class extends Error {
    code: string;
    status: number;
    constructor(message: string, code: string, status: number) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: vi.fn() },
  ApiError: FakeApiError,
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'x'),
}));
const hasRoleMock = vi.hoisted(() => vi.fn(() => true));
vi.mock('../../source/lib/auth', () => ({
  useAuth: () => ({ user: { role: 'vita_site_coordinator', roles: ['vita_site_coordinator'] }, loading: false }),
  hasRole: () => hasRoleMock(),
}));
vi.mock('react-helmet-async', () => ({ Helmet: () => null }));

import { ToastProvider } from '../../source/components/ui-lite';
import VitaRulesAdmin from '../../source/pages/VitaRulesAdmin';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  hasRoleMock.mockReturnValue(true);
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
    root.render(React.createElement(ToastProvider, null, React.createElement(VitaRulesAdmin)));
  });
};
const text = () => container.textContent ?? '';

describe('VitaRulesAdmin when the rules service is not set up', () => {
  beforeEach(() => {
    get.mockRejectedValue(
      new FakeApiError(
        'jawn_vita_efile_diy requires JAWN_API_RULES_CONTRACT_URL and JAWN_API_RULES_CONTRACT_TOKEN before rule drafts can be read or changed.',
        'RULES_CONTRACT_NOT_CONFIGURED',
        503,
      ),
    );
  });

  it('explains in plain words and never shows setting names', async () => {
    await render();
    expect(text()).toContain('Tax rule drafts are not available here');
    expect(text()).not.toContain('JAWN_API_RULES_CONTRACT');
  });

  it('hides the draft form and the review queue, so nothing claims the queue is empty', async () => {
    await render();
    expect(text()).not.toContain('Rule family');
    expect(text()).not.toContain('Save draft');
    expect(text()).not.toContain('No VITA drafts are waiting for review');
  });
});

describe('VitaRulesAdmin when loading fails for another reason', () => {
  it('shows the server message and no empty review queue', async () => {
    get.mockRejectedValue(new Error('The rules service is down'));
    await render();
    expect(text()).toContain('Tax rules could not be loaded');
    expect(text()).toContain('The rules service is down');
    expect(text()).not.toContain('No VITA drafts are waiting for review');
  });
});

describe('VitaRulesAdmin when the user is not an administrator', () => {
  it('shows the access required message without spinning or calling the API', async () => {
    hasRoleMock.mockReturnValue(false);
    await render();
    expect(text()).toContain('Administrator access required');
    expect(get).not.toHaveBeenCalled();
  });
});
