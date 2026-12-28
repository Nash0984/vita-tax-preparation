// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const state = vi.hoisted(() => ({ role: 'taxpayer' }));
const get = vi.fn();
const post = vi.fn();
vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code = 'x';
    status = 400;
    fields: Array<{ field: string; message: string }> = [];
  }
  return {
    api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
  };
});
vi.mock('../../source/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'demo.user', role: state.role, tenantId: 'demo' }, loading: false }),
  hasRole: (user: { role: string } | null, roles: string[]) => !!user && roles.includes(user.role),
}));
vi.mock('../../source/lib/router', () => ({
  useRouter: () => ({ path: '/', navigate: vi.fn() }),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));
vi.mock('../../source/components/ui-lite', async importOriginal => {
  const actual = await importOriginal<typeof import('../../source/components/ui-lite')>();
  return { ...actual, useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) };
});

import Form8879Sign from '../../source/pages/Form8879Sign';

const CONSENT = 'Under penalties of perjury, I declare that I have examined a copy of my return.';
const status = (over: Record<string, unknown> = {}) => ({
  status: 'pending_taxpayer',
  taxpayerSigned: false,
  spouseRequired: true,
  spouseSigned: false,
  eroAttested: false,
  ...over,
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  post.mockReset();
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
    root.render(React.createElement(HelmetProvider, null, React.createElement(Form8879Sign, { returnId: 'ret-1' })));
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
const type = async (el: Element, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const input = (labelStart: string) => {
  const label = Array.from(container.querySelectorAll('label')).find(l => l.textContent?.trim().startsWith(labelStart))!;
  return document.getElementById(label.getAttribute('for')!) as HTMLInputElement;
};

describe('Form 8879 page', () => {
  it('walks the filer through opening the declaration and signing it', async () => {
    state.role = 'taxpayer';
    get.mockResolvedValue({ viewer: 'taxpayer', form8879: status() });
    post.mockImplementation(async (url: string) => (url.endsWith('/signature-request') ? { consentText: CONSENT } : {}));
    await render();
    expect(container.textContent).toContain('Nothing is sent to the IRS from this page');
    await click(button('Read the declaration')!);
    expect(post).toHaveBeenCalledWith('/api/form8879/ret-1/signature-request', {});
    expect(container.textContent).toContain(CONSENT);
    await click(button('Sign Form 8879')!);
    expect(container.textContent).toContain('Check the box to agree before signing.');
    expect(post).toHaveBeenCalledTimes(1);
    await click(input('I have read'));
    await type(input('Type your full legal name'), 'Practice Taxpayer');
    await click(button('Sign Form 8879')!);
    expect(post).toHaveBeenLastCalledWith('/api/form8879/ret-1/sign', { typedName: 'Practice Taxpayer', consentAccepted: true });
  });

  it('sends the spouse to the spouse routes', async () => {
    state.role = 'taxpayer';
    get.mockResolvedValue({ viewer: 'spouse', form8879: status({ taxpayerSigned: true }) });
    post.mockImplementation(async (url: string) => (url.endsWith('/spouse-signature-request') ? { consentText: CONSENT } : {}));
    await render();
    expect(container.textContent).toContain('Sign as the spouse');
    await click(button('Read the declaration')!);
    expect(post).toHaveBeenCalledWith('/api/form8879/ret-1/spouse-signature-request', {});
    await click(input('I have read'));
    await type(input('Type your full legal name'), 'Practice Spouse');
    await click(button('Sign Form 8879')!);
    expect(post).toHaveBeenLastCalledWith('/api/form8879/ret-1/spouse-sign', { typedName: 'Practice Spouse', consentAccepted: true });
  });

  it('shows who has signed, and thanks a signer who is done', async () => {
    state.role = 'taxpayer';
    get.mockResolvedValue({ viewer: 'taxpayer', form8879: status({ taxpayerSigned: true, taxpayerTypedName: 'Practice Taxpayer' }) });
    await render();
    expect(container.textContent).toContain('Taxpayer: Signed by Practice Taxpayer');
    expect(container.textContent).toContain('Spouse: Not signed yet');
    expect(container.textContent).toContain('You have signed');
    expect(button('Read the declaration')).toBeUndefined();
  });

  it('shows only the ERO form to a coordinator once both have signed, and never the PIN field before', async () => {
    state.role = 'vita_site_coordinator';
    get.mockResolvedValue({ viewer: 'staff', form8879: status({ status: 'pending_taxpayer', taxpayerSigned: true }) });
    await render();
    expect(button('Attest as ERO')).toBeUndefined();
    expect(button('Read the declaration')).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    get.mockResolvedValue({ viewer: 'staff', form8879: status({ status: 'pending_ero', taxpayerSigned: true, spouseSigned: true }) });
    await render();
    const pin = input('ERO PIN');
    expect(pin.type).toBe('password');
    await click(button('Attest as ERO')!);
    expect(container.textContent).toContain('Enter a 5-digit PIN');
    expect(post).not.toHaveBeenCalled();
    await type(pin, '54321');
    await click(button('Attest as ERO')!);
    expect(post).toHaveBeenCalledWith('/api/form8879/ret-1/ero-attest', { eroPin: 54321 });
  });

  it('does not offer the ERO form to a preparer', async () => {
    state.role = 'vita_preparer';
    get.mockResolvedValue({ viewer: 'staff', form8879: status({ status: 'pending_ero', taxpayerSigned: true, spouseSigned: true }) });
    await render();
    expect(button('Attest as ERO')).toBeUndefined();
  });

  it('shows the error when the page cannot load', async () => {
    state.role = 'taxpayer';
    get.mockRejectedValue(new Error('Return not found'));
    await render();
    expect(container.textContent).toContain('We could not load Form 8879');
    expect(container.textContent).toContain('Return not found');
  });

  it('shows the server message when signing is refused', async () => {
    state.role = 'taxpayer';
    get.mockResolvedValue({ viewer: 'taxpayer', form8879: status({ spouseRequired: false }) });
    post.mockImplementation(async (url: string) => {
      if (url.endsWith('/signature-request')) return { consentText: CONSENT };
      throw new Error('Signing has not been opened for this return.');
    });
    await render();
    await click(button('Read the declaration')!);
    await click(input('I have read'));
    await type(input('Type your full legal name'), 'Practice Taxpayer');
    await click(button('Sign Form 8879')!);
    expect(container.textContent).toContain('Signing has not been opened for this return.');
  });
});
