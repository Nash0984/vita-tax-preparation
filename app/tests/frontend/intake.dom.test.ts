// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const post = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { post: (...a: unknown[]) => post(...a) },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'x'),
}));
vi.mock('../../source/lib/router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => React.createElement('a', { href: to }, children),
}));
vi.mock('react-helmet-async', () => ({ Helmet: () => null }));

import VitaIntake from '../../source/pages/VitaIntake';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  post.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
});

const h1 = () => container.querySelector('h1') as HTMLHeadingElement;
const text = () => container.textContent ?? '';
const button = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const field = (label: string) => {
  const found = [...container.querySelectorAll('label')].find((l) => l.textContent?.includes(label));
  if (!found) throw new Error(`no label ${label}`);
  return (found.htmlFor ? document.getElementById(found.htmlFor) : found.querySelector('input')) as HTMLInputElement;
};
const type = async (label: string, value: string) => {
  const input = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
};
const submitForm = async () => {
  await act(async () => {
    container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};
const render = async () => {
  await act(async () => {
    root.render(React.createElement(VitaIntake));
  });
};

async function fillToReview(opts: { income?: string; situation?: string } = {}) {
  await type('First name', 'Pat');
  await type('Last name', 'Example');
  await click(button('Next'));
  await click(field('Head of household'));
  await click(button('Next'));
  await type('Number of dependents', '1');
  await click(button('Next'));
  await click(field(opts.income ?? 'A job'));
  await click(button('Next'));
  if (!opts.income) {
    await type('Pay from jobs', '10000');
    await click(button('Next'));
  }
  if (opts.situation) await click(field(opts.situation));
  await click(button('Next'));
}

describe('VitaIntake interview', () => {
  it('asks one question at a time with a position and a focused heading', async () => {
    await render();
    expect(h1().textContent).toBe('What is your name?');
    expect(text()).toContain('Question 1 of 7');
    expect(document.activeElement).toBe(h1());
    expect(container.querySelectorAll('input').length).toBe(2);
  });

  it('labels every input and groups choices under a legend', async () => {
    await render();
    const labelled = (input: Element) =>
      (input.id && container.querySelector(`label[for="${input.id}"]`)) || input.closest('label');
    expect([...container.querySelectorAll('input')].every(labelled)).toBe(true);
    await type('First name', 'Pat');
    await type('Last name', 'Example');
    await click(button('Next'));
    expect(container.querySelector('fieldset legend')?.textContent).toBe('Filing status');
    expect([...container.querySelectorAll('input[type="radio"]')].every(labelled)).toBe(true);
  });

  it('stays on the question and shows an alert for each missing answer', async () => {
    await render();
    await click(button('Next'));
    expect(h1().textContent).toBe('What is your name?');
    const alerts = [...container.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
    expect(alerts).toEqual(['Please enter your first name.', 'Please enter your last name.']);
    expect(field('First name').getAttribute('aria-invalid')).toBe('true');
  });

  it('moves focus to the next question and keeps answers when going back', async () => {
    await render();
    await type('First name', 'Pat');
    await type('Last name', 'Example');
    await click(button('Next'));
    expect(h1().textContent).toBe('How will you file?');
    expect(document.activeElement).toBe(h1());
    await click(button('Back'));
    expect(field('First name').value).toBe('Pat');
  });

  it('requires a filing status and a dependents number', async () => {
    await render();
    await type('First name', 'Pat');
    await type('Last name', 'Example');
    await click(button('Next'));
    await click(button('Next'));
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/choose one/);
    await click(field('Single'));
    await click(button('Next'));
    await type('Number of dependents', '2.5');
    await click(button('Next'));
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/whole number/);
  });

  it('skips the amounts question when there was no income', async () => {
    await render();
    await fillToReview({ income: 'No income' });
    expect(h1().textContent).toBe('Check your answers');
    expect(text()).toContain('Question 6 of 6');
    expect(text()).not.toContain('About how much?');
  });

  it('lets "No income" replace other choices', async () => {
    await render();
    await type('First name', 'Pat');
    await type('Last name', 'Example');
    await click(button('Next'));
    await click(field('Single'));
    await click(button('Next'));
    await type('Number of dependents', '0');
    await click(button('Next'));
    await click(field('A job'));
    await click(field('No income'));
    expect(field('A job').checked).toBe(false);
    expect(field('No income').checked).toBe(true);
    await click(field('A job'));
    expect(field('No income').checked).toBe(false);
  });

  it('shows a review, posts exactly the intake fields and then lists what to bring', async () => {
    post.mockResolvedValue({});
    await render();
    await fillToReview({ situation: 'paid college tuition' });
    expect(h1().textContent).toBe('Check your answers');
    expect(text()).toContain('Pat Example');
    expect(text()).toContain('$10000');
    await click(button('Save my answers'));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/intake', {
      household: { firstName: 'Pat', lastName: 'Example', filingStatus: 'head_of_household', dependents: 1 },
      income: { wages: 10000, interest: 0, otherIncome: 0 },
    });
    expect(h1().textContent).toBe('Your answers are saved');
    expect(document.activeElement).toBe(h1());
    expect(text()).toContain('Every W-2 form');
    expect(text()).toContain('Form 1098-T');
    expect(text()).toContain('Do not upload documents');
  });

  it('shows an error, keeps the answers and allows a retry when saving fails', async () => {
    post.mockRejectedValueOnce(new Error('The server is busy.')).mockResolvedValueOnce({});
    await render();
    await fillToReview();
    await click(button('Save my answers'));
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('We could not save your answers');
    expect(alert?.textContent).toContain('The server is busy.');
    expect(h1().textContent).toBe('Check your answers');
    expect(text()).toContain('Pat Example');
    await click(button('Save my answers'));
    expect(post).toHaveBeenCalledTimes(2);
    expect(h1().textContent).toBe('Your answers are saved');
  });

  it('lets the person choose 2026, says it cannot be filed yet, and sends the year', async () => {
    // 2026 must differ from the default year (last year) for the page to send it.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T00:00:00Z') });
    post.mockResolvedValue({});
    await render();
    await type('First name', 'Pat');
    await type('Last name', 'Example');
    await click(button('Next'));
    await click(field('2025'));
    await click(field('2026'));
    expect(text()).toContain('2026 returns cannot be filed yet');
    await click(field('Single'));
    await click(button('Next'));
    await type('Number of dependents', '0');
    await click(button('Next'));
    await click(field('No income'));
    await click(button('Next'));
    await click(button('Next'));
    expect(text()).toContain('Tax year2026');
    await click(button('Save my answers'));
    expect(post.mock.calls.at(-1)![1]).toMatchObject({ taxYear: 2026 });
  });

  it('submits from the keyboard with Enter through the form', async () => {
    await render();
    await type('First name', 'Pat');
    await type('Last name', 'Example');
    await submitForm();
    expect(h1().textContent).toBe('How will you file?');
  });
});
