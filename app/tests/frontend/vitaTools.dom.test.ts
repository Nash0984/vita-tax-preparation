// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const get = vi.fn();
const post = vi.fn();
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
    api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
  };
});

import VitaCalculator from '../../source/pages/VitaCalculator';
import EitcInteractiveAtlas from '../../source/pages/EitcInteractiveAtlas';
import { ApiError } from '../../source/lib/api';

const atlas = {
  taxYear: 2025,
  federal: [0, 1, 2, 3].map((n) => ({
    qualifyingChildren: n,
    earnedIncomeLimit: 12730,
    maxCredit: [649, 4328, 7152, 8046][n],
    phaseInRate: 0.34,
    phaseOutRate: 0.1598,
    phaseOutStart: { joint: 30470, other: 23350 },
    phaseOutEnd: { joint: 57554, other: 50434 },
  })),
  investmentIncomeLimit: 11950,
  maryland: { stateNonrefundableRate: 0.5, stateRefundableRate: 0.45, unmarriedChildlessRate: 1, localRateMultiplier: 0.9 },
  pennsylvaniaWorkingPennsylvaniansPercent: 10,
};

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

const render = async (el: React.ReactElement) => {
  await act(async () => {
    root.render(el);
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

describe('VitaCalculator page', () => {
  beforeEach(() => {
    get.mockResolvedValue({ counties: ['allegany', 'baltimore_city'] });
  });

  it('loads counties and keeps submit disabled until one is chosen', async () => {
    await render(React.createElement(VitaCalculator));
    expect(container.textContent).toContain('Baltimore City');
    expect(button('Estimate tax').disabled).toBe(true);
    await change(byLabel('Maryland county'), 'baltimore_city');
    expect(button('Estimate tax').disabled).toBe(false);
  });

  it('starts with no state or county chosen and says which states the estimate supports', async () => {
    await render(React.createElement(VitaCalculator));
    expect(byLabel('Maryland county').value).toBe('');
    const note = container.querySelector('[data-testid="state-support-note"]');
    expect(note?.textContent).toMatch(/Maryland counties only/);
    expect(note?.textContent).toMatch(/Pennsylvania and other states are not available in this estimate yet/);
  });

  it('says it is an estimate and asks for no SSN or name', async () => {
    await render(React.createElement(VitaCalculator));
    expect(container.textContent).toContain('An estimate, not a return');
    expect(container.textContent).toMatch(/Do not type a Social Security number/);
    expect(container.querySelector('input[name*="ssn" i]')).toBeNull();
  });

  it('shows spouse fields only for married filing jointly', async () => {
    await render(React.createElement(VitaCalculator));
    expect(container.textContent).not.toContain('Spouse wages');
    await change(byLabel('Filing status'), 'married_joint');
    expect(container.textContent).toContain('Spouse wages');
    expect(container.textContent).toContain('Spouse age');
  });

  it('adds and removes dependents', async () => {
    await render(React.createElement(VitaCalculator));
    await act(async () => button('Add a dependent').click());
    expect(container.textContent).toContain('Dependent 1 age');
    await act(async () => button('Remove dependent 1').click());
    expect(container.textContent).toContain('No dependents added.');
  });

  it('posts whole-dollar numbers and shows the result, warning and unapproved citations', async () => {
    post.mockResolvedValue({
      taxYear: 2025,
      federal: { totalIncome: 30000, adjustedGrossIncome: 30000, standardDeduction: 15750, taxableIncome: 14250, incomeTaxBeforeCredits: 1450, earnedIncomeCredit: 0, childTaxCredit: 0, totalFederalTax: 1450, federalWithholding: 2000, refundOrOwed: 550 },
      citations: [{ id: 'us-04', citation: '26 U.S.C. § 63', title: 'Standard deduction', sourceUrl: 'https://example.test/63', approvalStatus: 'unapproved_reference_candidate' }],
      warnings: ['Check Schedule 8812.'],
      notice: 'This is an estimate.',
    });
    await render(React.createElement(VitaCalculator));
    await change(byLabel('Maryland county'), 'allegany');
    await change(byLabel('Your wages'), '30000');
    await change(byLabel('Federal tax withheld'), '2000');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const [path, body] = post.mock.calls[0]!;
    expect(path).toBe('/api/vita/estimate');
    expect(body).toMatchObject({ taxYear: 2025, filingStatus: 'single', marylandCounty: 'allegany', wages: 30000, federalWithholding: 2000, dependents: [] });
    expect(body.spouseAge).toBeUndefined();
    expect(container.textContent).toContain('$550.00');
    expect(container.textContent).toContain('Estimated refund');
    expect(container.textContent).toContain('Check Schedule 8812.');
    expect(container.textContent).toContain('Not yet checked');
    expect(container.textContent).toContain('This is an estimate.');
  });

  it('labels a negative result as an amount owed', async () => {
    post.mockResolvedValue({
      taxYear: 2025,
      federal: { totalIncome: 60000, adjustedGrossIncome: 60000, standardDeduction: 15750, taxableIncome: 44250, incomeTaxBeforeCredits: 5000, earnedIncomeCredit: 0, childTaxCredit: 0, totalFederalTax: 5000, federalWithholding: 0, refundOrOwed: -5000 },
      citations: [],
      warnings: [],
      notice: 'n',
    });
    await render(React.createElement(VitaCalculator));
    await change(byLabel('Maryland county'), 'allegany');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('Estimated amount owed');
    expect(container.textContent).toContain('$5,000.00');
  });

  it('shows server field errors next to their fields', async () => {
    post.mockRejectedValue(new ApiError('Check the highlighted fields.', 'INVALID_INPUT', 400, [{ field: 'wages', message: 'Too large.' }]));
    await render(React.createElement(VitaCalculator));
    await change(byLabel('Maryland county'), 'allegany');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(byLabel('Your wages').getAttribute('aria-invalid')).toBe('true');
    expect(container.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(container.textContent).toContain('Too large.');
    expect(container.textContent).not.toContain('Estimated refund');
  });

  it('shows a general error when the rules are not approved', async () => {
    post.mockRejectedValue(new ApiError('The tax rules for 2026 are not approved yet.', 'MANUAL_REVIEW_REQUIRED', 422));
    await render(React.createElement(VitaCalculator));
    await change(byLabel('Maryland county'), 'allegany');
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('not approved yet');
  });

  it('reports a county list failure', async () => {
    get.mockRejectedValue(new Error('Network down'));
    await render(React.createElement(VitaCalculator));
    expect(container.textContent).toContain('Network down');
  });
});

describe('EitcInteractiveAtlas page', () => {
  it('renders the parameter table, state notes and the investment limit', async () => {
    get.mockResolvedValue(atlas);
    await render(React.createElement(EitcInteractiveAtlas));
    expect(get).toHaveBeenCalledWith('/api/vita/eitc-atlas?taxYear=2025');
    expect(container.textContent).toContain('$4,328');
    expect(container.textContent).toContain('3 or more');
    expect(container.textContent).toContain('10% of the federal credit');
    expect(container.textContent).toContain('$11,950');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);
  });

  it('reloads for another year', async () => {
    get.mockResolvedValue(atlas);
    await render(React.createElement(EitcInteractiveAtlas));
    await change(byLabel('Tax year'), '2024');
    expect(get).toHaveBeenLastCalledWith('/api/vita/eitc-atlas?taxYear=2024');
  });

  it('shows an error and no table when parameters are unavailable', async () => {
    get.mockRejectedValue(new Error('The tax rules for 2024 are not approved yet.'));
    await render(React.createElement(EitcInteractiveAtlas));
    expect(container.textContent).toContain('not approved yet');
    expect(container.querySelector('table')).toBeNull();
  });

  it('says a state value is not published instead of inventing one', async () => {
    get.mockResolvedValue({ ...atlas, maryland: null, pennsylvaniaWorkingPennsylvaniansPercent: null });
    await render(React.createElement(EitcInteractiveAtlas));
    expect(container.textContent).toContain('not published for this year');
  });

  it('computes a scenario through the server and explains a zero', async () => {
    get.mockResolvedValue(atlas);
    post.mockResolvedValue({ credit: 0, reason: 'income_over_limit', notice: 'Use the EIC Table.' });
    await render(React.createElement(EitcInteractiveAtlas));
    expect(button('Find the credit').disabled).toBe(true);
    await change(byLabel('Earned income'), '80000');
    await act(async () => {
      container.querySelector('form[aria-label="Try an earned income credit scenario"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(post.mock.calls[0]![1]).toMatchObject({ taxYear: 2025, earnedIncome: 80000, adjustedGrossIncome: 80000, marriedFilingJointly: false });
    expect(container.textContent).toContain('$0');
    expect(container.textContent).toContain('at or over the end of the phase-out');
    expect(container.textContent).toContain('Use the EIC Table.');
  });
});
