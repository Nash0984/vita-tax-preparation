// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const get = vi.fn();
const put = vi.fn();
vi.mock('../../source/lib/api', () => ({
  api: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) },
  ApiError: class extends Error {},
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
}));
vi.mock('../../source/lib/router', () => ({
  useRouter: () => ({ path: '/', navigate: vi.fn() }),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));

import ClientQuestions from '../../source/pages/ClientQuestions';
import ClientQuestionsCard from '../../source/components/ClientQuestionsCard';

const status = (over: Record<string, unknown> = {}) => ({
  taxYear: 2026,
  calculated: true,
  asksAboutRefundedCredits: true,
  refundedPart: 7400,
  signers: [
    { role: 'taxpayer', answeredAt: null, accountLinked: true },
    { role: 'spouse', answeredAt: null, accountLinked: true },
  ],
  viewer: 'taxpayer',
  ...over,
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  put.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = async (questions: unknown, element = React.createElement(ClientQuestions, { returnId: 'ret-1' }) as React.ReactElement) => {
  get.mockResolvedValue({ questions });
  await act(async () => root.render(React.createElement(HelmetProvider, null, element)));
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
};
const text = () => container.textContent!;
const radio = (name: string, value: string) => container.querySelector(`input[name="${name}"][value="${value}"]`) as HTMLInputElement | null;
const click = async (el: HTMLElement) => act(async () => el.click());
const saveButton = () => [...container.querySelectorAll('button')].find(b => b.textContent === 'Save my answers') as HTMLButtonElement | undefined;
const confirmBox = () => container.querySelector('input[type="checkbox"]') as HTMLInputElement;

describe('questions only the client can answer', () => {
  it("asks in the forms' own words, with nothing chosen, and marks Schedule 3-A as a draft", async () => {
    await render(status());
    expect(text()).toContain(
      'At the time you file your return, are you, and your spouse if filing jointly, a U.S. citizen, U.S. national, or an alien lawfully authorized to work in the U.S.?',
    );
    expect(text()).toContain('Do you want to receive your federal public benefit?');
    expect(text()).toContain('Schedule 3-A is still an IRS draft');
    expect(text()).toContain('$7,400.00 of your credits');
    expect(text()).toContain('Your spouse answers in their own account.');
    expect(container.querySelectorAll('input:checked')).toHaveLength(0);
    // Line 8 comes only after "yes" on line 7.
    expect(text()).not.toContain('Are you or your spouse a U.S. citizen, U.S. national, or qualified alien?');
    await click(radio('receive', 'yes')!);
    expect(text()).toContain('Are you or your spouse a U.S. citizen, U.S. national, or qualified alien?');
  });

  it('names every missing answer and sends nothing', async () => {
    await render(status());
    await click(radio('receive', 'yes')!);
    await click(saveButton()!);
    expect([...container.querySelectorAll('[role="alert"]')].filter(a => a.textContent === 'Choose an answer.')).toHaveLength(2);
    expect(text()).toContain('Check the box if you answered these yourself.');
    expect(put).not.toHaveBeenCalled();
  });

  it.each([
    ['work', 'work'],
    ['eligible', 'eligible'],
  ])('stops at "I am not sure" on the %s question, points to legal help and offers no way to save', async (_label, name) => {
    await render(status());
    await click(radio('receive', 'yes')!);
    await click(radio(name, 'not_sure')!);
    expect(text()).toContain('Stop here and get advice first');
    expect(text()).toContain('immigration lawyer or an accredited representative');
    expect(saveButton()).toBeUndefined();
    expect(put).not.toHaveBeenCalled();
  });

  it('sends the answers once, then leaves none of them on the screen', async () => {
    put.mockResolvedValue({ questions: status({ signers: [{ role: 'taxpayer', answeredAt: '2027-02-01T15:00:00Z', accountLinked: true }] }) });
    await render(status());
    await click(radio('work', 'yes')!);
    await click(radio('receive', 'yes')!);
    await click(radio('eligible', 'yes')!);
    await click(confirmBox());
    await click(saveButton()!);
    expect(put).toHaveBeenCalledWith('/api/returns/ret-1/client-answers', {
      citizenOrAuthorizedToWork: 'yes',
      receiveFederalPublicBenefit: 'yes',
      eligibleForFederalPublicBenefit: 'yes',
      answeredByMyself: true,
    });
    expect(text()).toContain('Your answers are saved');
    expect(container.querySelector('input')).toBeNull();
  });

  it('does not send line 8 after "no" on line 7, even when it was chosen first', async () => {
    put.mockResolvedValue({ questions: status() });
    await render(status());
    await click(radio('work', 'yes')!);
    await click(radio('receive', 'yes')!);
    await click(radio('eligible', 'not_sure')!);
    await click(radio('receive', 'no')!);
    await click(confirmBox());
    await click(saveButton()!);
    expect(put.mock.calls[0]![1]).toEqual({ citizenOrAuthorizedToWork: 'yes', receiveFederalPublicBenefit: 'no', answeredByMyself: true });
  });

  it('asks the spouse only the work question', async () => {
    await render(status({ viewer: 'spouse' }));
    expect(radio('work', 'yes')).not.toBeNull();
    expect(radio('receive', 'yes')).toBeNull();
    expect(text()).not.toContain('Schedule 3-A is still an IRS draft');
  });

  it('shows the date of earlier answers but not the answers, and says when there is nothing to do', async () => {
    await render(status({ signers: [{ role: 'taxpayer', answeredAt: '2027-02-01T15:00:00Z', accountLinked: true }] }));
    expect(text()).toContain('You answered on');
    expect(text()).toContain('Your earlier answers are not shown.');
    expect(container.querySelectorAll('input:checked')).toHaveLength(0);
    await render(status({ calculated: false }), React.createElement(ClientQuestions, { returnId: 'ret-2' }));
    expect(text()).toContain('Your volunteer has to finish the figures first.');
    await render(null, React.createElement(ClientQuestions, { returnId: 'ret-3' }));
    expect(text()).toContain('Nothing to answer here');
  });

  it('keeps the answers on the page when saving fails', async () => {
    put.mockRejectedValue(new Error('The server is busy.'));
    await render(status({ asksAboutRefundedCredits: false }));
    await click(radio('work', 'no')!);
    await click(confirmBox());
    await click(saveButton()!);
    expect(text()).toContain('Your answers were not saved');
    expect(radio('work', 'no')!.checked).toBe(true);
  });
});

describe('the card staff see', () => {
  it('shows who has answered and tells staff not to answer or ask', async () => {
    await render(
      status({
        viewer: null,
        signers: [
          { role: 'taxpayer', answeredAt: '2027-02-01T15:00:00Z', accountLinked: true },
          { role: 'spouse', answeredAt: null, accountLinked: false },
        ],
      }),
      React.createElement(ClientQuestionsCard, { returnId: 'ret-1' }),
    );
    expect(text()).toContain('Taxpayer: Answered');
    expect(text()).toContain('Spouse: No account linked yet');
    expect(text()).toContain('Do not answer for the client, tell them what to choose, or ask what they chose.');
    expect(container.querySelector('input')).toBeNull();
  });
});
