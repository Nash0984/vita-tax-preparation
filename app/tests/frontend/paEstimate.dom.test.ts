// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const post = vi.fn();
const get = vi.fn();
const put = vi.fn();
const download = vi.fn();
vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code: string;
    status: number;
    fields: Array<{ field: string; message: string }>;
    constructor(message: string, code = 'x', status = 400, fields: Array<{ field: string; message: string }> = []) {
      super(message);
      this.code = code;
      this.status = status;
      this.fields = fields;
    }
  }
  return {
    api: {
      get: (...a: unknown[]) => get(...a),
      post: (...a: unknown[]) => post(...a),
      put: (...a: unknown[]) => put(...a),
      download: (...a: unknown[]) => download(...a),
    },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
  };
});
vi.mock('../../source/lib/router', () => ({
  RouterProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  useRouter: () => ({ path: '/', navigate: vi.fn() }),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));

import PaEstimate from '../../source/pages/PaEstimate';
import { ApiError } from '../../source/lib/api';
import { RouterProvider } from '../../source/lib/router';

const response = {
  estimateOnly: true,
  taxYear: 2025,
  pennsylvania: {
    income: { totalPAIncome: 30000 },
    paStateTax: 921,
    paFlatTaxRate: 0.0307,
    paResidentCredit: 0,
    credits: { paTaxForgiveness: 0, workingPennsylvaniansTaxCredit: 0, totalCredits: 0, forgivenessPct: 0 },
    taxAfterCredits: 921,
    paWithholding: 1000,
    estimatedPayments: 0,
    totalPayments: 1000,
    refund: 79,
  },
  citations: [
    { id: 'pa-23', jurisdictionCode: 'PA', citation: '72 P.S. § 7302', title: 'Pennsylvania Personal Income Tax Rate', sourceUrl: 'https://example.gov/x', approvalStatus: 'unapproved_reference_candidate' },
  ],
  notice: 'An estimate for practice and screening. It is not a return.',
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  post.mockReset();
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
    root.render(React.createElement(RouterProvider, null, el));
  });
};
const change = async (el: Element, value: string) => {
  await act(async () => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const byLabel = (text: string) => {
  const label = Array.from(container.querySelectorAll('label')).find((l) => l.textContent?.replace(/\s*\*$/, '').trim() === text);
  if (!label) throw new Error(`No label "${text}". Labels: ${Array.from(container.querySelectorAll('label')).map((l) => l.textContent).join(' | ')}`);
  return document.getElementById(label.getAttribute('for')!) as HTMLInputElement;
};
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
const submit = async () => {
  await act(async () => {
    container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};

describe('PaEstimate page', () => {
  it('says it is an estimate, asks for no SSN or name, and starts with nothing chosen', async () => {
    await render(React.createElement(PaEstimate));
    expect(container.textContent).toContain('An estimate, not a return');
    expect(container.textContent).toMatch(/Do not type a Social Security number/);
    expect(container.querySelector('input[name*="ssn" i]')).toBeNull();
    expect(byLabel('Schedule SP filing category').value).toBe('');
  });

  it('allows a negative amount only on the three lines where PA allows a loss', async () => {
    await render(React.createElement(PaEstimate));
    ['Net business profit', 'Net gain from sale of property', 'Rents, royalties, patents'].forEach(label => {
      expect(byLabel(label).min, label).toBe('');
    });
    ['Compensation (wages)', 'Interest income', 'Dividend income'].forEach(label => {
      const input = Array.from(container.querySelectorAll('label')).find(l => l.textContent?.trim().startsWith(label));
      expect(input, label).toBeDefined();
      expect((document.getElementById(input!.getAttribute('for')!) as HTMLInputElement).min, label).toBe('0');
    });
    expect(container.textContent).toMatch(/never reduces another class/);
  });

  it('keeps submit disabled until the filing category is chosen', async () => {
    await render(React.createElement(PaEstimate));
    expect(button('Estimate Pennsylvania tax').disabled).toBe(true);
    await change(byLabel('Schedule SP filing category'), 'unmarried_separated_deceased');
    expect(button('Estimate Pennsylvania tax').disabled).toBe(false);
  });

  it('posts whole-dollar numbers with the stated credits and shows the result and unapproved citations', async () => {
    post.mockResolvedValue(response);
    await render(React.createElement(PaEstimate));
    await change(byLabel('Schedule SP filing category'), 'unmarried_separated_deceased');
    await change(byLabel('Compensation (wages)'), '30000');
    await change(byLabel('PA tax withheld'), '1000');
    await change(byLabel('Schedule SP eligibility income'), '30000');
    await submit();
    expect(post).toHaveBeenCalledTimes(1);
    const [url, body] = post.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe('/api/vita/pa-estimate');
    expect(body).toMatchObject({
      taxYear: 2025,
      compensationIncome: 30000,
      paWithholding: 1000,
      paResidentCredit: 0,
      federalEarnedIncomeCredit: 0,
      taxForgiveness: { eligibilityIncomeDollars: 30000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 },
    });
    expect(body).not.toHaveProperty('philadelphia');
    expect(container.textContent).toContain('$921');
    expect(container.textContent).toContain('Estimated refund');
    expect(container.textContent).toContain('$79');
    expect(container.textContent).toContain('72 P.S. § 7302');
    expect(container.textContent).toContain('Not yet checked');
  });

  it('sends the Philadelphia block only when the box is ticked, with both halves of the year', async () => {
    post.mockResolvedValue(response);
    await render(React.createElement(PaEstimate));
    await change(byLabel('Schedule SP filing category'), 'married');
    await act(async () => {
      (byLabel('Include Philadelphia wage tax') as HTMLInputElement).click();
    });
    await change(byLabel('Philadelphia wages before July 1'), '10000');
    await change(byLabel('Philadelphia wages from July 1'), '10000');
    await submit();
    const body = (post.mock.calls[0] as [string, Record<string, unknown>])[1];
    expect(body.philadelphia).toMatchObject({ resident: true, wagesBeforeJuly1: 10000, wagesOnOrAfterJuly1: 10000 });
  });

  it('shows a refused year as plain words, not a code', async () => {
    post.mockRejectedValue(new ApiError('The tax rules for 2024 are not approved yet. A person must review them first.', 'MANUAL_REVIEW_REQUIRED', 422));
    await render(React.createElement(PaEstimate));
    await change(byLabel('Schedule SP filing category'), 'married');
    await submit();
    expect(container.textContent).toContain('not approved yet');
    expect(container.textContent).not.toContain('MANUAL_REVIEW_REQUIRED');
  });

  it('shows field errors beside the fields', async () => {
    post.mockRejectedValue(new ApiError('Check the highlighted fields.', 'INVALID_INPUT', 400, [{ field: 'compensationIncome', message: 'Too small' }]));
    await render(React.createElement(PaEstimate));
    await change(byLabel('Schedule SP filing category'), 'married');
    await submit();
    expect(container.textContent).toContain('Too small');
  });
});

describe('PaEstimate saved to a return', () => {
  const stored = {
    id: 'pa-1',
    federalReturnId: 'ret-1',
    taxYear: 2025,
    status: 'draft',
    input: {
      taxYear: 2025, compensationIncome: 38000, interestIncome: 0, dividendIncome: 0, netBusinessProfit: 0, netGainFromProperty: 0,
      rentalRoyaltyIncome: 0, estateTrustIncome: 0, gamblingWinnings: 0, paWithholding: 1100, estimatedPayments: 0,
      paResidentCredit: 0, federalEarnedIncomeCredit: 0,
      taxForgiveness: { eligibilityIncomeDollars: 38000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 },
    },
    result: response,
  };
  const renderFor = async (returnId: string) => {
    await act(async () => {
      root.render(React.createElement(RouterProvider, null, React.createElement(PaEstimate, { returnId })));
    });
  };
  const text = () => container.textContent ?? '';
  const buttonText = (needle: string) => Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(needle)) as HTMLButtonElement | undefined;
  const inputByLabel = (label: string) => {
    const l = Array.from(container.querySelectorAll('label')).find(x => x.textContent?.startsWith(label))!;
    return container.querySelector(`#${l.getAttribute('for')}`) as HTMLInputElement | HTMLSelectElement;
  };

  beforeEach(() => {
    get.mockReset();
    put.mockReset();
    download.mockReset();
  });

  it('loads the stored record into the form and shows its saved result', async () => {
    get.mockResolvedValue({ paReturns: [stored] });
    await renderFor('ret-1');
    expect(get).toHaveBeenCalledWith('/api/pa-returns?federalReturnId=ret-1');
    expect(inputByLabel('Compensation').value).toBe('38000');
    expect(text()).toContain('Saved on this return');
    expect(text()).toContain('Pennsylvania estimate for 2025');
  });

  it('updates the record with PUT and shows the recomputed result', async () => {
    get.mockResolvedValue({ paReturns: [stored] });
    put.mockResolvedValue({ paReturn: { ...stored, result: { ...response, pennsylvania: { ...response.pennsylvania, paStateTax: 1000 } } } });
    await renderFor('ret-1');
    await act(async () => buttonText('Save to the return')!.click());
    expect(put).toHaveBeenCalledWith('/api/pa-returns/pa-1', { input: expect.objectContaining({ taxYear: 2025, compensationIncome: 38000 }) });
    expect(post).not.toHaveBeenCalled();
    expect(text()).toContain('$1,000.00');
  });

  it('creates the record with POST when none exists yet', async () => {
    get.mockResolvedValue({ paReturns: [], federalTaxYear: 2025 });
    post.mockResolvedValue({ paReturn: stored });
    await renderFor('ret-1');
    expect(text()).toContain('No Pennsylvania record is saved on this return yet');
    expect(buttonText('Download PA-40 draft XML')).toBeUndefined();
    const category = inputByLabel('Schedule SP filing category') as HTMLSelectElement;
    await act(async () => {
      category.value = 'married';
      category.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => buttonText('Save to the return')!.click());
    expect(post).toHaveBeenCalledWith('/api/pa-returns', { federalReturnId: 'ret-1', input: expect.objectContaining({ taxYear: 2025 }) });
  });

  it('downloads PA-40 draft XML for a saved 2025 record', async () => {
    const createObjectURL = vi.fn(() => 'blob:pa40-draft');
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const appendSpy = vi.spyOn(document.body, 'appendChild');
    try {
      get.mockResolvedValue({ paReturns: [stored] });
      download.mockResolvedValue(new Blob(['<PennsylvaniaReturn/>'], { type: 'application/xml' }));
      await renderFor('ret-1');

      const btn = buttonText('Download PA-40 draft XML');
      expect(btn).toBeDefined();
      expect(btn!.disabled).toBe(false);

      await act(async () => btn!.click());
      expect(download).toHaveBeenCalledWith('/api/pa-returns/pa-1/xml', { headers: { Accept: 'application/xml' } });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const anchor = appendSpy.mock.calls.map((args) => args[0]).find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement);
      expect(anchor?.download).toBe('pa40-2025-draft.xml');
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:pa40-draft');
    } finally {
      clickSpy.mockRestore();
      appendSpy.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('shows a plain-language alert when downloading PA-40 XML fails', async () => {
    get.mockResolvedValue({ paReturns: [stored] });
    download.mockRejectedValue(new ApiError('Complete the taxpayer name, SSN, and address on the federal return before downloading PA-40 XML.', 'PA_XML_INCOMPLETE', 422));
    await renderFor('ret-1');
    await act(async () => buttonText('Download PA-40 draft XML')!.click());
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Could not download PA-40 XML');
    expect(alert?.textContent).toContain('Complete the taxpayer name, SSN, and address');
  });

  it('disables PA-40 XML download for 2026 with a plain-language explanation', async () => {
    const stored2026 = {
      ...stored,
      taxYear: 2026,
      input: { ...stored.input, taxYear: 2026 },
      result: { ...response, taxYear: 2026 },
    };
    get.mockResolvedValue({ paReturns: [stored2026], federalTaxYear: 2026 });
    await renderFor('ret-1');
    const btn = buttonText('Download PA-40 draft XML');
    expect(btn).toBeDefined();
    expect(btn!.disabled).toBe(true);
    expect(text()).toContain('PA-40 draft XML is not available for 2026 until Pennsylvania releases its 2026 forms.');
  });

  it('shows the server message when saving is refused', async () => {
    get.mockResolvedValue({ paReturns: [stored] });
    put.mockRejectedValue(new ApiError('The Pennsylvania tax rules for 2026 are not approved yet. A person must review them first.', 'MANUAL_REVIEW_REQUIRED', 422));
    await renderFor('ret-1');
    await act(async () => buttonText('Save to the return')!.click());
    expect(text()).toContain('not approved yet');
  });

  it('keeps the estimate-only page unchanged when no return is given', async () => {
    await act(async () => {
      root.render(React.createElement(RouterProvider, null, React.createElement(PaEstimate)));
    });
    expect(get).not.toHaveBeenCalled();
    expect(buttonText('Save to the return')).toBeUndefined();
    expect(buttonText('Download PA-40 draft XML')).toBeUndefined();
    expect(text()).toContain('Estimate Pennsylvania tax');
  });
});

describe('PaEstimate joint income by spouse', () => {
  const text = () => container.textContent ?? '';
  const label = (start: string) => Array.from(container.querySelectorAll('label')).find(l => l.textContent?.startsWith(start));
  beforeEach(() => {
    post.mockReset();
    get.mockReset();
  });

  it('shows the spouse fields only when ticked, and sends them', async () => {
    post.mockResolvedValue({ ...response, jointIncome: { netBusinessProfit: { taxpayer: 10000, spouse: -4000, reported: 10000 }, netGainFromProperty: { taxpayer: 0, spouse: 0, reported: 0 }, rentalRoyaltyIncome: { taxpayer: 0, spouse: 0, reported: 0 } } });
    await act(async () => {
      root.render(React.createElement(RouterProvider, null, React.createElement(PaEstimate)));
    });
    expect(label("Spouse's net business profit")).toBeUndefined();
    expect(text()).toContain('PA does not let spouses offset');
    const box = label("Enter the spouse's net profit or loss separately")!;
    const checkbox = container.querySelector(`#${box.getAttribute('for')}`) as HTMLInputElement;
    await act(async () => checkbox.click());
    const field = container.querySelector(`#${label("Spouse's net business profit")!.getAttribute('for')}`) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '-4000');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const category = container.querySelector(`#${label('Schedule SP filing category')!.getAttribute('for')}`) as HTMLSelectElement;
    await act(async () => {
      category.value = 'married';
      category.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => (Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Estimate Pennsylvania tax')) as HTMLButtonElement).click());
    expect(post.mock.calls[0][1].spouse).toEqual({ netBusinessProfit: -4000, netGainFromProperty: 0, rentalRoyaltyIncome: 0 });
    expect(text()).toContain('Joint income, by spouse');
    const row = Array.from(container.querySelectorAll('tbody tr')).find(tr => tr.textContent?.includes('Net business profit (line 4)'))!;
    expect(row.textContent).toContain('$10,000.00');
    expect(row.textContent).toContain('-$4,000.00');
  });
});
