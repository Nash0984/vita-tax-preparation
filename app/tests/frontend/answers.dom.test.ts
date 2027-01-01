// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a) },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'x'),
}));

import VitaChat from '../../source/pages/VitaChat';
import VitaCounselorAssistant from '../../source/pages/VitaCounselorAssistant';
import { REFUNDED_CREDIT_RULE } from '../../shared/refundedCreditRule';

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
const ask = async (text: string) => {
  const input = container.querySelector('input[type="text"], input:not([type])') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    container.querySelector('form[aria-label]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};

describe('VitaChat page', () => {
  it('shows an approved answer with its IRS source', async () => {
    get.mockResolvedValue({ results: [{ id: 'a', title: 'What to bring', summary: 'Bring a photo ID.', url: 'https://www.irs.gov/x' }] });
    await act(async () => {
      root.render(React.createElement(VitaChat));
    });
    await ask('what do I bring');
    expect(get).toHaveBeenCalledWith('/api/vita/search?q=what%20do%20I%20bring');
    expect(container.textContent).toContain('Bring a photo ID.');
    expect(container.querySelector('a[href="https://www.irs.gov/x"]')).toBeTruthy();
  });

  it('says when nothing matches and sends the volunteer to a person', async () => {
    get.mockResolvedValue({ results: [] });
    await act(async () => {
      root.render(React.createElement(VitaChat));
    });
    await ask('bitcoin mining');
    expect(container.textContent).toContain('No approved answer found');
    expect(container.textContent).toContain('ask a VITA volunteer');
  });

  it('says it does not write new answers and warns against typing personal data', async () => {
    await act(async () => {
      root.render(React.createElement(VitaChat));
    });
    expect(container.textContent).toContain('It does not write new answers');
    expect(container.textContent).toContain('Do not type a taxpayer');
  });

  it('refuses an empty question without calling the server', async () => {
    await act(async () => {
      root.render(React.createElement(VitaChat));
    });
    await ask('   ');
    expect(get).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Type a question first.');
  });

  it('shows an error card when search fails and keeps earlier answers', async () => {
    get.mockResolvedValueOnce({ results: [{ id: 'a', title: 'First', summary: 'One.' }] }).mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      root.render(React.createElement(VitaChat));
    });
    await ask('first');
    await ask('second');
    expect(container.textContent).toContain('offline');
    expect(container.textContent).toContain('One.');
    expect(container.textContent).toContain('No IRS link is recorded');
  });

  it('puts the newest exchange first', async () => {
    get.mockResolvedValue({ results: [] });
    await act(async () => {
      root.render(React.createElement(VitaChat));
    });
    await ask('older');
    await ask('newer');
    const titles = Array.from(container.querySelectorAll('.ui-card h2, .ui-card-title')).map((n) => n.textContent);
    expect(titles.findIndex((t) => t === 'newer')).toBeLessThan(titles.findIndex((t) => t === 'older'));
  });
});

describe('VitaCounselorAssistant page', () => {
  it('shows questions, references and the stop rule for the first situation', async () => {
    await act(async () => {
      root.render(React.createElement(VitaCounselorAssistant));
    });
    expect(container.textContent).toContain('Who did the child live with');
    expect(container.querySelector('a[href="https://www.irs.gov/publications/p501"]')).toBeTruthy();
    expect(container.textContent).toContain('Do not guess');
  });

  it('changes the content when another situation is picked', async () => {
    await act(async () => {
      root.render(React.createElement(VitaCounselorAssistant));
    });
    const select = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'self-employment');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('Do they have records');
    expect(container.textContent).not.toContain('Who did the child live with');
  });

  it('states no tax rule on the page', async () => {
    await act(async () => {
      root.render(React.createElement(VitaCounselorAssistant));
    });
    expect(container.textContent).not.toMatch(/\$\d/);
  });
});

describe('personal details in a search', () => {
  it('refuses a Social Security number before any request and shows the message', async () => {
    await act(async () => {
      root.render(React.createElement(VitaChat));
    });
    await ask('my number is 900-70-1234');
    expect(get).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Remove Social Security numbers');
    expect(container.textContent).not.toContain('900-70-1234 ');
    const input = container.querySelector('input[type="text"], input:not([type])') as HTMLInputElement;
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('still sends an ordinary question', async () => {
    get.mockResolvedValue({ results: [] });
    await act(async () => {
      root.render(React.createElement(VitaCounselorAssistant));
    });
    await ask('earned income credit');
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('Counselor assistant, 2026 rule on refunded credits', () => {
  const pickTopic = async (id: string) => {
    await act(async () => {
      root.render(React.createElement(VitaCounselorAssistant));
    });
    const select = container.querySelector('select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, id);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says first that the topic does not cover 2025 returns, and shows the check date and sources', async () => {
    // The day the sources were read, so the test follows each update of the note.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${REFUNDED_CREDIT_RULE.checkedOn}T12:00:00Z`) });
    await pickTopic('refunded-credits-2026');
    const text = container.textContent!;
    expect(text).toContain('It does not apply to 2025 returns');
    expect(text.indexOf('It does not apply to 2025 returns')).toBeLessThan(text.indexOf('Ask the taxpayer'));
    const checked = new Date(`${REFUNDED_CREDIT_RULE.checkedOn}T00:00:00Z`).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    });
    expect(text).toContain(`Checked against the sources on ${checked}.`);
    expect(text).toContain('Do not file a draft form.');
    expect(container.querySelector('a[href="https://www.govinfo.gov/content/pkg/FR-2026-12-23/html/2026-26208.htm"]')).toBeTruthy();
    expect(text).not.toContain('This note may be out of date');
  });

  it('warns once the note is past its recheck date', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T12:00:00Z') });
    await pickTopic('refunded-credits-2026');
    expect(container.textContent).toContain('This note may be out of date');
    expect(container.textContent).toContain('January 4, 2027');
  });

  it('shows no rule note on the other topics', async () => {
    await pickTopic('filing-status');
    expect(container.textContent).not.toContain('About this new rule');
  });
});
