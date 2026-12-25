// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
vi.mock('../../source/lib/api', () => ({ api: { get: (...a: unknown[]) => get(...a) } }));

import PracticeBanner, { resetPracticeBannerCache } from '../../source/components/PracticeBanner';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  resetPracticeBannerCache();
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
    root.render(React.createElement(PracticeBanner));
  });
};

describe('PracticeBanner', () => {
  it('says this is a practice site when demo mode is on', async () => {
    get.mockResolvedValue({ enabled: true, personas: [] });
    await render();
    expect(container.textContent).toContain('Practice site');
    expect(container.textContent).toContain('Do not enter real information');
    expect(get).toHaveBeenCalledWith('/api/auth/demo/status');
  });

  it.each([
    ['demo mode is off', () => get.mockResolvedValue({ enabled: false })],
    ['the status is missing (404)', () => get.mockRejectedValue(new Error('Not found'))],
    ['enabled is not the boolean true', () => get.mockResolvedValue({ enabled: 'true' })],
  ])('shows nothing when %s', async (_name, arrange) => {
    arrange();
    await render();
    expect(container.textContent).toBe('');
  });

  it('asks the server once, however many pages mount it', async () => {
    get.mockResolvedValue({ enabled: true });
    await render();
    act(() => root.unmount());
    root = createRoot(container);
    await render();
    expect(get).toHaveBeenCalledTimes(1);
  });
});
