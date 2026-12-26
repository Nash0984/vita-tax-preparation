// @vitest-environment jsdom
/**
 * Going from one household's address straight to another's, with the real router and routes.
 * The second page must not keep the first household's return: a save would overwrite it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const household = (id: string, firstName: string, wages: number, returnId: string | null) => ({
  id, taxYear: 2025, primaryFirstName: firstName, primaryLastName: 'Practice', filingStatus: 'single', state: 'PA',
  practice: true, scenario: null, income: { wages, interest: 0, otherIncome: 0 },
  prefill: { taxpayer: { ssn: '900-70-0101', age: 40 }, spouse: null, dependents: [], address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' } },
  returnId, returnStatus: returnId ? 'draft' : null,
});
const savedReturn = (id: string) => ({ return: { id, filingStatus: 'single', taxYear: 2025, efileStatus: 'draft', adjustedGrossIncome: null, taxableIncome: null, totalTax: null, refundAmount: null, form1040Data: null } });

const { get, post, patch } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../../source/lib/api', () => ({
  api: { get, post, patch },
  ApiError: class extends Error {},
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : 'error'),
}));
vi.mock('../../source/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'demo.preparer', role: 'vita_preparer', tenantId: 'demo' }, loading: false }),
  hasRole: () => true,
}));

import App from '../../source/App';
import { RouterProvider } from '../../source/lib/router';
import { ToastProvider } from '../../source/components/ui-lite';

// Tells React that act() is in use, so it does not warn on every update.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const open = async (address: string) => {
  await act(async () => { window.location.hash = address; });
  await settle();
};
const press = async (name: string) => {
  const button = [...container.querySelectorAll('button')].find(candidate => candidate.textContent === name);
  if (!button) throw new Error(`No button "${name}"`);
  await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await settle();
};

beforeEach(() => {
  get.mockImplementation(async (url: string) => {
    if (url === '/api/intake/queue') return { sessions: [household('in-pat', 'Pat', 38000, 'ret-pat'), household('in-drew', 'Drew', 36000, null)] };
    if (url.startsWith('/api/returns/')) return savedReturn(url.split('/').pop()!);
    if (url.endsWith('/readiness')) return { ready: false, blockers: [], reasons: [] };
    return {};
  });
  post.mockResolvedValue(savedReturn('ret-drew'));
  patch.mockResolvedValue({});
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('changing the address from one household to another', () => {
  it('starts a new return for the second household and leaves the first one alone', async () => {
    window.location.hash = '#/prepare/in-pat';
    await act(async () => {
      root.render(React.createElement(HelmetProvider, null,
        React.createElement(RouterProvider, null, React.createElement(ToastProvider, null, React.createElement(App)))));
    });
    await settle();
    expect(container.textContent).toContain('Prepare the return for Pat Practice');
    expect(container.innerHTML).toContain('ret-pat');

    await open('#/prepare/in-drew');
    expect(container.textContent).toContain('Prepare the return for Drew Practice');
    expect(container.innerHTML).not.toContain('ret-pat');

    await press('Save the return');
    expect(patch).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith('/api/returns', expect.objectContaining({ intakeSessionId: 'in-drew' }));
  });
});
