// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();

vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code: string;
    status: number;
    fields: Array<{ field: string; message: string }> = [];
    constructor(message: string, code = 'x', status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }
  return {
    api: {
      get: (...args: unknown[]) => get(...args),
      post: (...args: unknown[]) => post(...args),
      put: (...args: unknown[]) => put(...args),
      patch: vi.fn(),
      delete: vi.fn(),
    },
    ApiError,
    errorMessage: (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.'),
  };
});

const authState = vi.hoisted(() => ({ role: 'vita_preparer' }));
vi.mock('../../source/lib/auth', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  useAuth: () => ({
    user: { id: 'u1', username: 'demo.user', role: authState.role, tenantId: 'demo-site' },
    loading: false,
    logout: vi.fn(),
  }),
  hasRole: (user: { role: string } | null, roles: string[]) => Boolean(user && roles.includes(user.role)),
}));

import App from '../../source/App';
import CarryforwardLookup from '../../source/pages/CarryforwardLookup';
import { RouterProvider } from '../../source/lib/router';
import { ToastProvider } from '../../source/components/ui-lite';

const QUEUE_ROWS = [
  { id: 'sess-2025', taxYear: 2025, primaryFirstName: 'Pat', primaryLastName: 'Practice-Single' },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  authState.role = 'vita_preparer';
  get.mockReset();
  post.mockReset();
  put.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === '/api/intake/queue') return { sessions: QUEUE_ROWS };
    throw new Error(`unexpected GET ${url}`);
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = async (el: React.ReactElement) => {
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, el));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const input = (labelStart: string) => {
  const label = Array.from(container.querySelectorAll('label')).find((l) =>
    l.textContent?.replace(/\s*\*$/, '').trim().startsWith(labelStart),
  );
  if (!label) {
    throw new Error(`No label "${labelStart}"`);
  }
  return document.getElementById(label.getAttribute('for')!) as HTMLInputElement;
};

const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as
    | HTMLButtonElement
    | undefined;

const type = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const click = async (el: Element) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('CarryforwardLookup page', () => {
  it('clears the SSN after lookup match and loads the prior-year summary in step 2', async () => {
    post.mockResolvedValue({ match: true, priorSessionId: 'sess-2025' });
    get.mockImplementation(async (url: string) => {
      if (url === '/api/intake/queue') return { sessions: QUEUE_ROWS };
      if (url === '/api/carryforward/prior/sess-2025') {
        return {
          prior: {
            sessionId: 'sess-2025',
            taxYear: 2025,
            firstName: 'Pat',
            lastName: 'Practice-Single',
            filingStatus: 'married_joint',
            dependents: 2,
            income: { wages: 38000, interest: 120, otherIncome: 500 },
          },
        };
      }
      throw new Error(`unexpected GET ${url}`);
    });

    await render(React.createElement(CarryforwardLookup));
    await type(input('Taxpayer SSN'), '900-70-0101');
    await click(button('Check for prior-year record')!);

    expect(post).toHaveBeenCalledWith('/api/carryforward/lookup', { ssn: '900-70-0101', taxYear: 2026 });
    expect(input('Taxpayer SSN').value).toBe('');
    expect(container.textContent).toContain('Prior-year record found');
    expect(get).not.toHaveBeenCalledWith('/api/carryforward/prior/sess-2025');

    await click(button('Load prior-year summary')!);
    expect(get).toHaveBeenCalledWith('/api/carryforward/prior/sess-2025');
    expect(container.textContent).toContain('Pat Practice-Single');
    expect(container.textContent).toContain('Married filing jointly');
    expect(container.textContent).toContain('$38,000.00');
    expect(container.textContent).toContain('$120.00');
    expect(container.textContent).toContain('$500.00');
  });

  it('shows no match and clears the SSN without requesting prior-year data', async () => {
    post.mockResolvedValue({ match: false });
    await render(React.createElement(CarryforwardLookup));
    await type(input('Taxpayer SSN'), '900-70-9999');
    await click(button('Check for prior-year record')!);

    expect(input('Taxpayer SSN').value).toBe('');
    expect(container.textContent).toContain('No prior-year match');
    expect(container.textContent).toContain('tax year 2025');
    expect(get).not.toHaveBeenCalledWith(expect.stringContaining('/prior/'));
  });

  it('indexes an intake session and clears the SSN input immediately', async () => {
    put.mockResolvedValue(undefined);
    await render(React.createElement(CarryforwardLookup));
    await type(input('Taxpayer SSN for this intake'), '900-70-0101');
    await click(button('Save blind index')!);

    expect(put).toHaveBeenCalledWith('/api/carryforward/sessions/sess-2025/ssn-index', {
      ssn: '900-70-0101',
    });
    expect(input('Taxpayer SSN for this intake').value).toBe('');
    expect(container.textContent).toContain('Blind index saved');
    expect(container.textContent).toContain('tax year 2026');
  });

  it.each([
    [422, 'Enter the 9 digits of the Social Security number.'],
    [429, 'Too many lookups. Try again later.'],
    [503, 'Returning-client lookup is not set up on this server.'],
  ])('surfaces %i errors in a persistent alert and clears the SSN', async (_status, message) => {
    post.mockRejectedValue(new Error(message));
    await render(React.createElement(CarryforwardLookup));
    await type(input('Taxpayer SSN'), '900-70-0101');
    await click(button('Check for prior-year record')!);

    expect(input('Taxpayer SSN').value).toBe('');
    expect(container.textContent).toContain('Lookup failed');
    expect(container.textContent).toContain(message);
  });

  it.each(['vita_quality_reviewer', 'taxpayer'])(
    'denies /carryforward access to %s',
    async (role) => {
      authState.role = role;
      window.location.hash = '#/carryforward';
      await render(
        React.createElement(
          RouterProvider,
          null,
          React.createElement(ToastProvider, null, React.createElement(App)),
        ),
      );
      expect(container.textContent).toContain('Role-specific access required');
      expect(container.textContent).not.toContain('Check for prior-year record');
    },
  );
});
