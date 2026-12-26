// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import { QUALITY_REVIEW_CHECKLIST } from '../../shared/qualityReviewChecklist';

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
vi.mock('../../source/lib/router', () => ({
  useRouter: () => ({ path: '/', navigate: vi.fn() }),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));
vi.mock('../../source/components/ui-lite', async importOriginal => {
  const actual = await importOriginal<typeof import('../../source/components/ui-lite')>();
  return { ...actual, useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) };
});

import ReviewReturn from '../../source/pages/ReviewReturn';

const detail = (over: Record<string, unknown> = {}) => ({
  id: 'ret-1',
  filingStatus: 'married_joint',
  intakeSessionId: 'in-1',
  taxYear: 2025,
  efileStatus: 'draft',
  adjustedGrossIncome: 5300000,
  taxableIncome: 2800000,
  totalTax: 280000,
  refundAmount: 0,
  form1040Data: {
    taxpayerInfo: { firstName: 'Jordan', lastName: 'Practice-Family', ssn: '900-70-0201', age: 34 },
    spouseInfo: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 },
    address: { street: '2 Practice Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
    dependents: [{}, {}],
    income: { w2Income: 5200000, interest: 12000, otherIncome: 0 },
  },
  ...over,
});

const serve = (readiness: { ready: boolean; missing: string[] }, returnDetail = detail()) =>
  get.mockImplementation(async (url: string) => {
    if (url === '/api/returns/ret-1') return { return: returnDetail };
    if (url === '/api/ret-1/readiness') return readiness;
    if (url === '/api/intake/in-1') {
      if (intakeFails) throw new Error('Intake not available.');
      return { session: { primaryFirstName: 'Jordan', primaryLastName: 'Practice-Family', maritalStatusDec31: 'single', metadata: { dependents: 2, income: { wages: 52000, interest: 120, otherIncome: 0 } } } };
    }
    throw new Error(`unexpected GET ${url}`);
  });
let intakeFails = false;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  intakeFails = false;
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
    root.render(React.createElement(HelmetProvider, null, React.createElement(ReviewReturn, { returnId: 'ret-1' })));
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
const choose = async (el: Element, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const type = async (el: Element, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const control = (labelStart: string) => {
  const label = Array.from(container.querySelectorAll('label')).find(l => l.textContent?.replace(/\s*\*$/, '').trim() === labelStart);
  if (!label) throw new Error(`No label "${labelStart}"`);
  return document.getElementById(label.getAttribute('for')!) as HTMLInputElement & HTMLSelectElement;
};
const answerAll = async (answer = 'pass') => {
  for (let i = 1; i <= QUALITY_REVIEW_CHECKLIST.length; i += 1) {
    await choose(control(`Answer for item ${i}`), answer === 'pass' || QUALITY_REVIEW_CHECKLIST[i - 1]!.canBeNotApplicable ? answer : 'pass');
  }
};

describe('Quality review page', () => {
  it('shows the return with SSNs masked until the reviewer asks, and all 18 items', async () => {
    serve({ ready: false, missing: ['quality_review', 'taxpayer_advice'] });
    await render();
    expect(container.textContent).toContain('Taxpayer: Jordan Practice-Family, age 34, SSN ***-**-0201');
    expect(container.textContent).toContain('Spouse: Alex Practice-Family, age 33, SSN ***-**-0202');
    expect(container.textContent).not.toContain('900-70-0201');
    expect(container.textContent).toContain('Total federal tax: $2,800.00');
    expect(container.textContent).toContain('Dependents: 2');
    await click(button('Show the SSNs to check them')!);
    expect(container.textContent).toContain('SSN 900-70-0201');
    expect(container.querySelectorAll('fieldset').length).toBe(18);
    expect(container.textContent).toContain('Pub 5838 section 5-3');
  });

  it('shows the reviewer the 2026 form lines, an open refund and what the year waits on', async () => {
    const figures = {
      taxYear: 2026,
      lines: { line1z: 41000, line27a: 4000, line32a: 4000, line32b: null, line34: null, line37: null, line24a: 0 },
      schedule3A: { formStatus: 'draft', ruleInForce: true, refundedPart: 4000, answerNeeded: true },
      refundOrOwed: { creditsPaidOut: 4000, creditsNotPaidOut: 0 },
      checks: [],
    };
    serve(
      { ready: false, missing: ['efile_not_open_for_tax_year', 'quality_review'] },
      detail({ taxYear: 2026, refundAmount: null, form1040Data: { ...detail().form1040Data, form1040For2026: figures } }),
    );
    await render();
    expect(container.textContent).toContain('2026 returns cannot be filed yet');
    expect(container.textContent).toContain('Refund: Not settled. See the form lines below.');
    expect(container.textContent).toContain('32aRefundable credits$4,000.00');
    expect(container.textContent).toContain('The IRS has not opened e-file for this tax year.');
  });

  it('refuses to submit until every item is answered, and names the problem', async () => {
    serve({ ready: false, missing: ['quality_review'] });
    await render();
    await click(button('Submit the review')!);
    expect(container.textContent).toContain('Answer every item before you submit.');
    expect(container.textContent).toContain('Choose an answer.');
    expect(post).not.toHaveBeenCalled();
  });

  it('offers not applicable only where the item allows it', async () => {
    serve({ ready: false, missing: ['quality_review'] });
    await render();
    QUALITY_REVIEW_CHECKLIST.forEach((item, index) => {
      const options = Array.from(control(`Answer for item ${index + 1}`).options).map(o => o.value);
      expect(options.includes('not_applicable'), item.id).toBe(item.canBeNotApplicable);
    });
  });

  it('asks for a reason on a failed item, then sends the answers in the server shape', async () => {
    serve({ ready: false, missing: ['quality_review'] });
    post.mockResolvedValue({ ok: true });
    await render();
    await answerAll();
    await choose(control('Answer for item 12'), 'fail');
    await click(button('Submit the review')!);
    expect(container.textContent).toContain('Say what was wrong');
    expect(post).not.toHaveBeenCalled();
    await type(control('What was wrong (item 12)'), 'EITC child does not qualify');
    await click(button('Submit the review')!);
    const [url, body] = post.mock.calls[0]!;
    expect(url).toBe('/api/quality-review');
    expect(body.returnId).toBe('ret-1');
    expect(body.checklist).toHaveLength(18);
    expect(body.checklist[11]).toEqual({ itemId: 'credits', answer: 'fail', reason: 'EITC child does not qualify' });
    expect(body.checklist[0]).toEqual({ itemId: 'photo_id_reverified', answer: 'pass' });
  });

  it('shows the server message when the review is refused', async () => {
    serve({ ready: false, missing: ['quality_review'] });
    post.mockRejectedValue(new Error('Separation of duties: quality reviewer cannot be the preparer'));
    await render();
    await answerAll();
    await click(button('Submit the review')!);
    expect(container.textContent).toContain('Separation of duties');
  });

  it('shows the advice form only after a passing review, and records the ID re-check and the contact method', async () => {
    serve({ ready: false, missing: ['taxpayer_advice', 'taxpayer_signature', 'form_8879_ceremony'] });
    post.mockResolvedValue({ advisedAt: 'x' });
    await render();
    expect(container.textContent).toContain('Advise the taxpayer');
    await click(button('Record the advice')!);
    expect(container.textContent).toContain('Confirm that you checked the photo ID again.');
    expect(container.textContent).toContain('Say how you contacted the taxpayer.');
    expect(post).not.toHaveBeenCalled();
    await click(control('I checked the photo ID again.'));
    await choose(control('How did you contact the taxpayer?'), 'phone');
    await click(button('Record the advice')!);
    expect(post).toHaveBeenCalledWith('/api/quality-review/advice', { returnId: 'ret-1', idRechecked: true, contactMethod: 'phone' });
  });

  it('hides the advice form before the review passes and says so once the advice is done', async () => {
    serve({ ready: false, missing: ['quality_review', 'taxpayer_advice'] });
    await render();
    expect(container.textContent).not.toContain('Advise the taxpayer');
    act(() => root.unmount());
    root = createRoot(container);
    serve({ ready: false, missing: ['taxpayer_signature'] });
    await render();
    expect(container.textContent).toContain('The taxpayer was advised');
    expect(container.textContent).not.toContain('Record the advice');
  });

  it('warns when the preparer has not finished and locks a queued return', async () => {
    serve({ ready: false, missing: ['form1040_xml', 'preparer_attestation'] });
    await render();
    expect(container.textContent).toContain('The preparer has not finished');
    expect(button('Submit the review')!.disabled).toBe(true);
    act(() => root.unmount());
    root = createRoot(container);
    serve({ ready: true, missing: [] }, detail({ efileStatus: 'queued' }));
    await render();
    expect(container.textContent).toContain('This return is locked');
    expect(container.textContent).toContain('Every step is done');
  });

  it('shows an error when the return cannot be opened', async () => {
    get.mockRejectedValue(new Error('Return not found'));
    await render();
    expect(container.textContent).toContain('We could not open this return');
    expect(container.textContent).toContain('Return not found');
  });
});

describe('what the taxpayer reported at intake', () => {
  it('shows the intake beside the return and flags a difference in filing status', async () => {
    serve({ ready: false, missing: ['quality_review'] });
    await render();
    const text = container.textContent ?? '';
    expect(text).toContain('What the taxpayer reported at intake');
    const row = Array.from(container.querySelectorAll('tbody tr')).find(tr => tr.textContent?.includes('Filing status')) as HTMLElement;
    expect(row.textContent).toContain('Single');
    expect(row.textContent).toContain('Married filing jointly');
    expect(row.textContent).toContain('Differs');
    const wages = Array.from(container.querySelectorAll('tbody tr')).find(tr => tr.textContent?.includes('Wages from W-2')) as HTMLElement;
    expect(wages.textContent).toContain('Same');
  });

  it('says the intake could not be read, and still shows the rest of the page', async () => {
    intakeFails = true;
    serve({ ready: false, missing: ['quality_review'] });
    await render();
    expect(container.textContent).toContain('We could not read the intake');
    expect(container.textContent).toContain('Quality review checklist');
  });

  it('shows nothing about intake for a return that did not start from one', async () => {
    serve({ ready: false, missing: ['quality_review'] }, detail({ intakeSessionId: null }));
    await render();
    expect(container.textContent).not.toContain('What the taxpayer reported at intake');
  });
});
