// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a), download: vi.fn() },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'x'),
}));
vi.mock('../../source/lib/router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => React.createElement('a', { href: to }, children),
}));
vi.mock('react-helmet-async', () => ({ Helmet: () => null }));

import TaxpayerDashboard from '../../source/pages/TaxpayerDashboard';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = async (returns: unknown[], sessions: unknown[]) => {
  get.mockImplementation(async (path: string) => {
    if (path === '/api/returns') return { returns };
    if (path === '/api/intake') return { sessions };
    throw new Error('not found');
  });
  await act(async () => {
    root.render(React.createElement(TaxpayerDashboard));
  });
};

describe('TaxpayerDashboard household labels', () => {
  const sessions = [
    { id: 'i1', taxYear: 2025, label: 'Pat Practice-Single', createdAt: '2026-12-25T10:00:00Z' },
    { id: 'i2', taxYear: 2025, label: 'Jordan Practice-Family', createdAt: '2026-12-25T10:00:00Z' },
    { id: 'i3', taxYear: 2025, label: null, createdAt: '2026-12-25T10:00:00Z' },
  ];

  it('names each waiting intake that has a label, and leaves the others plain', async () => {
    await render([], sessions);
    const text = container.textContent ?? '';
    expect(text).toContain('2025 tax return for Pat Practice-Single');
    expect(text).toContain('2025 tax return for Jordan Practice-Family');
    expect(text.match(/2025 tax return(?! for)/g)).toHaveLength(1);
  });

  it('names a return by the label of the intake it came from', async () => {
    await render([{ id: 'r1', taxYear: 2025, status: 'prepared', intakeSessionId: 'i1', refundAmount: 492951 }], sessions);
    const text = container.textContent ?? '';
    expect(text).toContain('2025 tax return for Pat Practice-Single');
    // The intake with a return is not listed a second time as waiting.
    expect(text.match(/for Pat Practice-Single/g)).toHaveLength(1);
    expect(text).toContain('$4,929.51');
  });
});
