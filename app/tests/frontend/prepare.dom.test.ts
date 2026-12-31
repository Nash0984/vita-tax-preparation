// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code = 'x';
    status = 400;
    fields: Array<{ field: string; message: string }> = [];
  }
  return {
    api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a) },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
  };
});
const authState = vi.hoisted(() => ({ role: 'vita_preparer' }));
vi.mock('../../source/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'demo.user', role: authState.role, tenantId: 'demo' }, loading: false }),
  hasRole: (user: { role: string } | null, roles: string[]) => !!user && roles.includes(user.role),
}));
vi.mock('../../source/lib/router', () => ({
  useRouter: () => ({ path: '/', navigate: vi.fn() }),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => React.createElement('a', { href: `#${to}` }, children),
}));
vi.mock('../../source/components/ui-lite', async importOriginal => {
  const actual = await importOriginal<typeof import('../../source/components/ui-lite')>();
  return { ...actual, useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) };
});

import PrepareQueue from '../../source/pages/PrepareQueue';
import PrepareReturn from '../../source/pages/PrepareReturn';

const single = {
  id: 'in-1',
  taxYear: 2025,
  primaryFirstName: 'Pat',
  primaryLastName: 'Practice-Single',
  filingStatus: 'single',
  state: 'PA',
  practice: true,
  scenario: 'Single filer in Pennsylvania.',
  income: { wages: 38000, interest: 0, otherIncome: 0 },
  prefill: {
    taxpayer: { ssn: '900-70-0101', age: 40 },
    spouse: null,
    dependents: [],
    address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
  },
  returnId: null,
  returnStatus: null,
};
const joint = {
  ...single,
  id: 'in-2',
  primaryFirstName: 'Jordan',
  primaryLastName: 'Practice-Family',
  filingStatus: 'married_joint',
  state: 'OH',
  prefill: {
    taxpayer: { ssn: '900-70-0201', age: 34 },
    spouse: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 },
    dependents: [{ firstName: 'Robin', lastName: 'Practice-Family', ssn: '900-70-0203', age: 8, relationship: 'child' }],
    address: { street: '2 Practice Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
  },
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const wrap = (el: React.ReactElement) => React.createElement(HelmetProvider, null, el);
const render = async (el: React.ReactElement) => {
  await act(async () => {
    root.render(wrap(el));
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
const type = async (el: Element, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const choose = async (el: Element, value: string) => {
  await act(async () => {
    (el as HTMLSelectElement).value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const input = (labelStart: string) => {
  const label = Array.from(container.querySelectorAll('label')).find(l => l.textContent?.replace(/\s*\*$/, '').trim().startsWith(labelStart));
  if (!label) throw new Error(`No label "${labelStart}". Labels: ${Array.from(container.querySelectorAll('label')).map(l => l.textContent).join(' | ')}`);
  return document.getElementById(label.getAttribute('for')!) as HTMLInputElement;
};

describe('Prepare queue', () => {
  it('lists the intakes with the practice badge and a link to each', async () => {
    get.mockResolvedValue({ sessions: [single, { ...joint, returnId: 'ret-9', returnStatus: 'draft' }] });
    await render(React.createElement(PrepareQueue));
    expect(get).toHaveBeenCalledWith('/api/intake/queue');
    expect(container.textContent).toContain('Pat Practice-Single');
    expect(container.textContent).toContain('Practice');
    expect(container.textContent).toContain('Married filing jointly');
    const links = Array.from(container.querySelectorAll('a')).map(a => a.getAttribute('href'));
    expect(links).toEqual(['#/prepare/in-1', '#/prepare/in-2']);
    expect(container.textContent).toContain('Not started');
    expect(container.textContent).toContain('Return started');
  });

  it('shows a Review link only to a reviewer, coordinator or admin, and only once a return exists', async () => {
    const rows = [single, { ...joint, returnId: 'ret-9', returnStatus: 'draft' }];
    get.mockResolvedValue({ sessions: rows });
    authState.role = 'vita_preparer';
    await render(React.createElement(PrepareQueue));
    expect(Array.from(container.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual(['#/prepare/in-1', '#/prepare/in-2']);
    act(() => root.unmount());
    root = createRoot(container);
    authState.role = 'vita_quality_reviewer';
    await render(React.createElement(PrepareQueue));
    expect(Array.from(container.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual(['#/prepare/in-1', '#/prepare/in-2', '#/review/ret-9']);
    authState.role = 'vita_preparer';
  });

  it('says so when nothing is assigned, and shows a load error', async () => {
    get.mockResolvedValue({ sessions: [] });
    await render(React.createElement(PrepareQueue));
    expect(container.textContent).toContain('No intakes are assigned to you.');
    act(() => root.unmount());
    root = createRoot(container);
    get.mockRejectedValue(new Error('Server down'));
    await render(React.createElement(PrepareQueue));
    expect(container.textContent).toContain('We could not load the intakes');
    expect(container.textContent).toContain('Server down');
  });
});

describe('Prepare return', () => {
  const queue = (rows: unknown[]) => get.mockImplementation(async (url: string) => {
    if (url === '/api/intake/queue') return { sessions: rows };
    throw new Error(`unexpected GET ${url}`);
  });

  it('starts filled from the practice household, with no spouse card on a single return', async () => {
    queue([single]);
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    expect(input('Taxpayer SSN').value).toBe('900-70-0101');
    expect(input('Wages from W-2').value).toBe('38000');
    expect(input('City').value).toBe('Harrisburg');
    expect(container.textContent).not.toContain('Spouse account');
    expect(
      Array.from(container.querySelectorAll('legend')).filter(
        (el) => el.textContent !== 'Choose how to get your refund',
      ),
    ).toHaveLength(0);
    expect(container.textContent).toContain('Nothing is sent to the IRS from this page');
  });

  it('saves a new return in cents, then calculates it', async () => {
    queue([single]);
    post.mockImplementation(async (url: string) => (url === '/api/returns' ? { return: { id: 'ret-1' } } : {}));
    get.mockImplementation(async (url: string) => {
      if (url === '/api/intake/queue') return { sessions: [single] };
      if (url === '/api/returns/ret-1') return { return: { id: 'ret-1', status: 'prepared', efileStatus: 'draft', adjustedGrossIncome: 3800000, taxableIncome: 2300000, totalTax: 250000, refundAmount: 0, form1040Data: {} } };
      if (url === '/api/ret-1/readiness') return { ready: false, missing: ['form1040_xml', 'quality_review'] };
      throw new Error(`unexpected GET ${url}`);
    });
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    await type(input('Federal income tax withheld'), '4100.50');
    await click(button('Save and calculate')!);
    const created = post.mock.calls.find(call => call[0] === '/api/returns')![1];
    expect(created).toMatchObject({ intakeSessionId: 'in-1', taxYear: 2025, filingStatus: 'single' });
    expect(created.form1040Data.income).toEqual({ w2Income: 3800000, federalWithholding: 410050, interest: 0, otherIncome: 0 });
    expect(created.form1040Data.taxpayerInfo).toEqual({ firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0101', age: 40 });
    expect(post).toHaveBeenCalledWith('/api/returns/ret-1/calculate', {});
    expect(container.textContent).toContain('Adjusted gross income: $38,000.00');
    expect(container.textContent).toContain('Total federal tax: $2,500.00');
    expect(container.textContent).toContain('The Form 1040 has not been built yet');
    expect(container.textContent).toContain('A quality reviewer has not reviewed the return.');
    // Staff reach the Form 8879 page from here: the signatures and the ERO PIN are done there.
    expect(container.querySelector('a[href="#/form8879/ret-1"]')?.textContent).toContain('Form 8879');
    // A Pennsylvania household links to its stored PA-40 record.
    expect(container.querySelector('a[href="#/pa-return/ret-1"]')).not.toBeNull();
  });

  it('shows a 2026 return as not ready to file, with its form lines and both refund results', async () => {
  const figures2026 = {
    taxYear: 2026,
    lines: {
      line1z: 41000, lines2bTo7a: 80, line8: 0, line9: 41080, line10: 0, line11a: 41080, line12e: 32200, line13a: 0, line15: 8880, line16: 888,
      line19: 888, line20: 0, line23: 0, line24a: 0, line25d: 0, line27a: 4000, line28: 3400, line29: 0, line32a: 7400, line32b: null, line34: null, line37: null,
    },
    schedule3A: { formStatus: 'draft', ruleInForce: true, refundedPart: 7400, answerNeeded: true },
    refundOrOwed: { creditsPaidOut: 7400, creditsNotPaidOut: 0 },
    checks: ['Check the Social Security numbers.'],
  };
    const row = { ...single, taxYear: 2026, returnId: 'ret-1' };
    get.mockImplementation(async (url: string) => {
      if (url === '/api/intake/queue') return { sessions: [row] };
      if (url === '/api/returns/ret-1') return { return: { id: 'ret-1', status: 'prepared', efileStatus: 'draft', adjustedGrossIncome: 4108000, taxableIncome: 888000, totalTax: 0, refundAmount: null, form1040Data: { form1040For2026: figures2026 } } };
      if (url === '/api/ret-1/readiness') return { ready: false, missing: ['efile_not_open_for_tax_year'] };
      throw new Error(`unexpected GET ${url}`);
    });
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    const shown = container.textContent!;
    expect(shown).toContain('2026 returns cannot be filed yet');
    expect(shown).toContain('The IRS has not opened e-file for this tax year.');
    expect(shown).toContain('27aEarned income credit$4,000.00');
    expect(shown).toContain('32bAmount from Schedule 3-AWaits for Schedule 3-A');
    expect(shown).toContain('If that part is paid out: refund $7,400.00');
    expect(shown).toContain('If it is not paid out: refund $0.00');
    expect(shown).toContain('Check the Social Security numbers.');
    expect(shown).not.toContain('Total federal tax:');
  });

  it('shows the 2025 form lines with the credits and the refund', async () => {
    const figures2025 = {
      taxYear: 2025,
      lines: {
        line1z: 0, lines2bTo7a: 21900, line8: 0, line9: 21900, line10: 0, line11a: 21900, line12e: 17750, line13b: 6000, line15: 0, line16: 0,
        line19: 0, line20: 0, line23: 0, line24: 0, line25d: 1200, line27a: 0, line28: 0, line29: 0, line32: 0, line33: 1200, line34: 1200, line37: 0,
      },
      checks: ['The app does not ask about tips.'],
    };
    get.mockImplementation(async (url: string) => {
      if (url === '/api/intake/queue') return { sessions: [{ ...single, returnId: 'ret-1' }] };
      if (url === '/api/returns/ret-1') return { return: { id: 'ret-1', status: 'prepared', efileStatus: 'draft', adjustedGrossIncome: 2190000, taxableIncome: 0, totalTax: 0, refundAmount: 120000, form1040Data: { form1040For2025: figures2025 } } };
      if (url === '/api/ret-1/readiness') return { ready: false, missing: [] };
      throw new Error(`unexpected GET ${url}`);
    });
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    const shown = container.textContent!;
    expect(shown).toContain('13bSchedule 1-A deductions, such as the senior deduction$6,000.00');
    expect(shown).toContain('34Refund$1,200.00');
    expect(shown).toContain('The app does not ask about tips.');
    expect(shown).not.toContain('Schedule 3-A');
  });

  it('refuses a bad SSN, shows the field error and sends nothing', async () => {
    queue([single]);
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    await type(input('Taxpayer SSN'), '12345');
    await click(button('Save and calculate')!);
    expect(container.textContent).toContain('Enter the SSN as 123-45-6789.');
    expect(container.textContent).toContain('Fix the highlighted fields first.');
    expect(post).not.toHaveBeenCalled();
  });

  it('offers the state as a fixed list of 2 letter codes, so a full name cannot be typed', async () => {
    queue([single]);
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    const state = input('State') as unknown as HTMLSelectElement;
    expect(state.tagName).toBe('SELECT');
    expect(state.value).toBe('PA');
    const values = Array.from(state.options).map(o => o.value);
    expect(values).toContain('MD');
    expect(values).toContain('OH');
    expect(values).not.toContain('Maryland');
    expect(Array.from(state.options).find(o => o.value === 'MD')?.textContent).toBe('MD, Maryland');
  });

  it('shows the spouse and dependent fields on a joint return, and asks for the county only for Maryland', async () => {
    queue([joint]);
    await render(React.createElement(PrepareReturn, { intakeId: 'in-2' }));
    expect(input('Spouse first name').value).toBe('Alex');
    expect(input('Dependent first name').value).toBe('Robin');
    expect(container.textContent).toContain('Dependents (1)');
    expect(() => input('Maryland county')).toThrow();
    await choose(input('State'), 'MD');
    expect(input('Maryland county')).toBeTruthy();
  });

  it('opens a saved return, patches it on save, attests, and links a spouse account', async () => {
    const saved = { ...joint, returnId: 'ret-2', returnStatus: 'draft' };
    patch.mockResolvedValue({});
    post.mockResolvedValue({});
    get.mockImplementation(async (url: string) => {
      if (url === '/api/intake/queue') return { sessions: [saved] };
      if (url === '/api/returns/ret-2') {
        return { return: { id: 'ret-2', status: 'prepared', efileStatus: 'draft', adjustedGrossIncome: 8600000, taxableIncome: 5600000, totalTax: -300000, refundAmount: 300000, form1040Data: {
          taxpayerInfo: { firstName: 'Jordan', lastName: 'Practice-Family', ssn: '900-70-0201', age: 34 },
          spouseInfo: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 },
          address: { street: '2 Practice Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
          income: { w2Income: 5200000, federalWithholding: 600000, interest: 12000, otherIncome: 0 },
          dependents: [],
        } } };
      }
      if (url === '/api/ret-2/readiness') return { ready: false, missing: ['spouse_not_linked', 'future_code'] };
      throw new Error(`unexpected GET ${url}`);
    });
    await render(React.createElement(PrepareReturn, { intakeId: 'in-2' }));
    expect(input('Wages from W-2').value).toBe('52000');
    expect(input('Federal income tax withheld').value).toBe('6000');
    expect(input('Interest').value).toBe('120');
    expect(container.textContent).toContain('This is a joint return and no spouse account is linked.');
    expect(container.textContent).toContain('Not ready: future_code');
    expect(container.querySelector('a[href^="#/pa-return/"]')).toBeNull();
    await click(button('Save the return')!);
    expect(patch).toHaveBeenCalledWith('/api/returns/ret-2', expect.objectContaining({ form1040Data: expect.any(Object) }));
    await click(button('Attest and build the Form 1040')!);
    expect(post).toHaveBeenCalledWith('/api/attestation', { returnId: 'ret-2', attestationText: expect.stringContaining('I prepared this return') });
    expect(button('Link the spouse account')!.disabled).toBe(true);
    await type(input('Spouse account username'), 'practice.spouse');
    await click(button('Link the spouse account')!);
    expect(post).toHaveBeenCalledWith('/api/returns/ret-2/spouse', { spouseUsername: 'practice.spouse' });
  });

  it('locks the buttons on a return that was queued, and shows when everything is done', async () => {
    const saved = { ...single, returnId: 'ret-3', returnStatus: 'queued' };
    get.mockImplementation(async (url: string) => {
      if (url === '/api/intake/queue') return { sessions: [saved] };
      if (url === '/api/returns/ret-3') return { return: { id: 'ret-3', status: 'queued', efileStatus: 'queued', adjustedGrossIncome: 1, taxableIncome: 1, totalTax: 1, refundAmount: 0, form1040Data: {} } };
      if (url === '/api/ret-3/readiness') return { ready: true, missing: [] };
      throw new Error(`unexpected GET ${url}`);
    });
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    expect(container.textContent).toContain('This return is locked');
    expect(button('Save and calculate')!.disabled).toBe(true);
    expect(button('Attest and build the Form 1040')!.disabled).toBe(true);
    expect(container.textContent).toContain('Every step is done');
  });

  it('sends blindness, full-time student, and disability checkboxes when checked and restores them on load', async () => {
    const saved = { ...joint, returnId: 'ret-flags', returnStatus: 'draft' };
    patch.mockResolvedValue({});
    get.mockImplementation(async (url: string) => {
      if (url === '/api/intake/queue') return { sessions: [saved] };
      if (url === '/api/returns/ret-flags') {
        return {
          return: {
            id: 'ret-flags',
            status: 'draft',
            efileStatus: 'draft',
            adjustedGrossIncome: null,
            taxableIncome: null,
            totalTax: null,
            refundAmount: null,
            form1040Data: {
              taxpayerInfo: { firstName: 'Jordan', lastName: 'Practice-Family', ssn: '900-70-0201', age: 66, isBlind: true },
              spouseInfo: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 65 },
              address: { street: '2 Practice Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
              income: { w2Income: 5200000, federalWithholding: 0, interest: 0, otherIncome: 0 },
              dependents: [{ firstName: 'Robin', lastName: 'Practice-Family', ssn: '900-70-0203', age: 21, relationship: 'child', fullTimeStudent: true }],
            },
          },
        };
      }
      if (url === '/api/ret-flags/readiness') return { ready: false, missing: [] };
      throw new Error(`unexpected GET ${url}`);
    });
    await render(React.createElement(PrepareReturn, { intakeId: 'in-2' }));
    expect(input('Taxpayer is legally blind').checked).toBe(true);
    expect(input('Spouse is legally blind').checked).toBe(false);
    expect(input('Full-time student').checked).toBe(true);
    expect(input('Permanently and totally disabled').checked).toBe(false);

    await click(input('Spouse is legally blind'));
    await click(input('Permanently and totally disabled'));
    await click(button('Save the return')!);

    const patched = patch.mock.calls.find(call => call[0] === '/api/returns/ret-flags')![1];
    expect(patched.form1040Data.taxpayerInfo.isBlind).toBe(true);
    expect(patched.form1040Data.spouseInfo.isBlind).toBe(true);
    expect(patched.form1040Data.dependents[0].fullTimeStudent).toBe(true);
    expect(patched.form1040Data.dependents[0].permanentlyDisabled).toBe(true);
  });

  it('says so when the intake is not in the list, and shows a server refusal', async () => {
    queue([single]);
    await render(React.createElement(PrepareReturn, { intakeId: 'nope' }));
    expect(container.textContent).toContain('This intake is not in your list.');
    act(() => root.unmount());
    root = createRoot(container);
    queue([single]);
    post.mockRejectedValue(new Error('Return fields are not editable'));
    await render(React.createElement(PrepareReturn, { intakeId: 'in-1' }));
    await click(button('Save and calculate')!);
    expect(container.textContent).toContain('Return fields are not editable');
  });
});
