// @vitest-environment jsdom
/**
 * A taxpayer may say no to a consent to use or to disclose, and the return still
 * gets done. Publication 4299 (Rev. 10-2026), "Taxpayer Consents": "Sites must
 * provide tax return preparation services regardless of the taxpayer's decision",
 * and must not use or disclose the data. The server side is covered in
 * apiContract.test.ts ("never makes a use or disclosure consent a condition of
 * filing") and in ieeBenefitScreeningReferral.service.test.ts (no consent, no referral).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
const post = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'x'),
}));

import ConsentToDisclose from '../../source/pages/ConsentToDisclose';
import ConsentToUse from '../../source/pages/ConsentToUse';
import { RouterProvider } from '../../source/lib/router';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset().mockResolvedValue({ returns: [{ id: 'ret-1', taxYear: 2025 }] });
  post.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe.each([
  ['use', ConsentToUse],
  ['disclose', ConsentToDisclose],
] as const)('saying no to the consent to %s', (_kind, Page) => {
  it('sends nothing to the server and says the return still gets done', async () => {
    await act(async () => {
      root.render(React.createElement(RouterProvider, null, React.createElement(Page)));
    });
    const no = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'No, I do not agree')!;
    await act(async () => no.click());
    expect(container.textContent).toContain('You said no');
    expect(container.textContent).toMatch(/still prepare and file your tax return/i);
    expect(post).not.toHaveBeenCalled();
  });
});
