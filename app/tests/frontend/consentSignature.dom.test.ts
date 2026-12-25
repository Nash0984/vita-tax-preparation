// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const get = vi.fn();
const post = vi.fn();
const navigate = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
  ApiError: class extends Error {},
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
}));
vi.mock('../../source/lib/router', () => ({ useRouter: () => ({ path: '/', navigate }) }));
vi.mock('../../source/components/ui-lite', async importOriginal => {
  const actual = await importOriginal<typeof import('../../source/components/ui-lite')>();
  return { ...actual, useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) };
});

import ConsentSignature from '../../source/pages/ConsentSignature';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  navigate.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = async (signerRole: 'taxpayer' | 'spouse') => {
  get.mockResolvedValue({ returns: [{ id: 'ret-1', taxYear: 2025, signerRole }] });
  post.mockResolvedValue({});
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, React.createElement(ConsentSignature, { returnId: 'ret-1' })));
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
};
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
const control = (start: string) => {
  const label = Array.from(container.querySelectorAll('label')).find(l => l.textContent?.trim().startsWith(start))!;
  return document.getElementById(label.getAttribute('for')!) as HTMLInputElement;
};
const button = (text: string) => Array.from(container.querySelectorAll('button')).find(b => b.textContent === text) as HTMLButtonElement;

describe('Consent and signature page', () => {
  it('records the e-file consent and the taxpayer signature for the filer', async () => {
    await render('taxpayer');
    expect(container.textContent).toContain('Consent to prepare and e-file your return');
    await click(control('I have read'));
    await type(control('Type your full legal name'), 'Practice Taxpayer');
    await click(button('Sign and continue'));
    expect(post.mock.calls.map(c => c[0])).toEqual(['/api/consent', '/api/signature']);
    expect(post.mock.calls[1]![1]).toMatchObject({ returnId: 'ret-1', signerRole: 'taxpayer', typedName: 'Practice Taxpayer' });
    expect(navigate).toHaveBeenCalledWith('/dashboard');
  });

  it('lets the spouse on a joint return sign for themselves and gives no consent for the filer', async () => {
    await render('spouse');
    expect(container.textContent).toContain('Sign the joint return as the spouse');
    expect(container.textContent).toContain('Sign as the spouse');
    await click(control('I have read'));
    await type(control('Type your full legal name'), 'Practice Spouse');
    await click(button('Sign and continue'));
    expect(post.mock.calls.map(c => c[0])).toEqual(['/api/signature']);
    expect(post.mock.calls[0]![1]).toMatchObject({ returnId: 'ret-1', signerRole: 'spouse', typedName: 'Practice Spouse' });
  });

  it('shows the server message when signing is refused, for example before the advice', async () => {
    await render('taxpayer');
    post.mockReset();
    post.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('The quality reviewer must go over your responsibilities with you before you sign.'));
    await click(control('I have read'));
    await type(control('Type your full legal name'), 'Practice Taxpayer');
    await click(button('Sign and continue'));
    expect(container.textContent).toContain('We could not record your signature');
    expect(container.textContent).toContain('go over your responsibilities');
    expect(navigate).not.toHaveBeenCalled();
  });
});
