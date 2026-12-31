// @vitest-environment jsdom
/**
 * Automated WCAG 2.2 AA checks (axe-core) on every page of the app.
 *
 * axe needs page layout to judge color contrast and jsdom has none, so contrast is
 * checked separately in tests/frontend/contrast.test.ts from the stylesheet. These
 * tests cover names, labels, roles, headings, landmarks, language and ARIA use.
 * They do not replace a person using a screen reader.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import axe from 'axe-core';

const me = vi.hoisted(() => ({ role: 'admin' }));

/** Made-up responses, shaped as each page expects, so every page renders its content. */
const fixtures = vi.hoisted(() => {
  const report = (period: string) => ({
    period, generatedAt: '2025-12-01T00:00:00Z', transmittedCount: 4, acceptedCount: 3, rejectedCount: 1,
    acceptanceRatePct: 75, reviewedCount: 5, averageReviewSeconds: 600,
  });
  const operations = {
    sponsors: [{ id: 's1', name: 'Practice Sponsor', contactName: null, contactEmail: null, contactPhone: null, active: true }],
    sites: [{ id: 'site1', sponsorId: 's1', name: 'Practice Site', addressLine1: null, addressLine2: null, city: null, state: null, postalCode: null, contactName: null, contactEmail: null, contactPhone: null, appointmentCapacity: 10, concurrentCapacity: 2, active: true }],
    certifications: [{ id: 'c1', volunteerUserId: 'v1', level: 'advanced', certificationNumber: 'PRACTICE', issuedAt: '2025-01-01T00:00:00Z', expiresAt: '2026-01-01T00:00:00Z', verificationStatus: 'verified', verifiedByUserId: null, verifiedAt: null }],
    assignments: [{ id: 'a1', siteId: 'site1', volunteerUserId: 'v1', role: 'vita_preparer', status: 'active', effectiveStatus: 'active', startsAt: '2025-01-01T00:00:00Z', endsAt: null, weeklyCapacityHours: 8 }],
    hours: [{ id: 'h1', siteId: 'site1', weekday: 1, openTime: '09:00', closeTime: '17:00', closed: false }],
    volunteers: [{ id: 'v1', username: 'demo.preparer', role: 'vita_preparer', active: true }],
  };
  const atlas = {
    taxYear: 2025,
    federal: [0, 1, 2, 3].map(n => ({
      qualifyingChildren: n, earnedIncomeLimit: 12730, maxCredit: [649, 4328, 7152, 8046][n]!, phaseInRate: 0.34, phaseOutRate: 0.1598,
      phaseOutStart: { joint: 30470, other: 23350 }, phaseOutEnd: { joint: 57554, other: 50434 },
    })),
    investmentIncomeLimit: 11950,
    maryland: { stateNonrefundableRate: 0.5, stateRefundableRate: 0.45, unmarriedChildlessRate: 1, localRateMultiplier: 0.9 },
    pennsylvaniaWorkingPennsylvaniansPercent: 10,
  };
  const byUrl: Record<string, unknown> = {
    '/api/auth/demo/status': {
      enabled: true,
      personas: [
        { key: 'taxpayer', label: 'Demo taxpayer', role: 'taxpayer' },
        { key: 'preparer', label: 'Demo preparer', role: 'vita_preparer' },
      ],
    },
    '/api/admin/site/dashboard': {
      volunteers: { volunteers: [{ id: 'v1', name: 'Practice Volunteer', role: 'vita_preparer', certLevel: 'advanced', canPerformQr: true, ptin: null }] },
      pendingQr: { items: [{ id: 'q1', sessionId: 'practice-single-wages', status: 'pending', queuedMinutes: 5 }] },
      throughput7: report('week'),
      throughput30: report('month'),
    },
    '/api/admin/site/operations': operations,
    '/api/vita/eitc-atlas?taxYear=2025': atlas,
    '/api/vita/knowledge/status': {
      totalChunks: 42,
      embeddedChunks: 0,
      byJurisdiction: { US: 20, PA: 11, MD: 11 },
      byApprovalStatus: { approved: 30, unapproved_reference_candidate: 12 },
      embeddingConfigured: false,
      embeddingModel: 'gemini-embedding-2',
      generationConfigured: false,
      generationModel: 'gemini-helium',
      rulesJawnConfigured: false,
      rulesJawnSource: null,
    },
    '/api/post-filing/cases': { cases: [] },
    '/api/post-filing/report': { averageResolutionSeconds: 3600, byCategory: { refund_status: 2 } },
    '/api/post-filing/readiness': { ready: false, gates: { retention: true } },
    '/api/admin/rules/catalog': {
      ruleTypes: [{ ruleType: 'credit', ruleSet: 'federal', label: 'Credit rule', authorityFamilies: ['irc'], applicabilityFields: ['taxYear'], description: 'A credit rule.' }],
      jurisdictionCodes: ['US', 'PA'],
      note: 'Practice catalog.',
    },
    '/api/admin/rules/drafts': { items: [] },
    '/api/efile/rejected': { returns: [
      { id: 'ret-9', rejectCode: 'R0000-902', rejectReason: 'Duplicate', rejectedAt: '2025-02-01T09:00:00Z', rejectNotice: { state: 'overdue', dueAt: '2025-02-02T09:00:00Z', overdueMinutes: 195 } },
      { id: 'ret-8', rejectCode: null, rejectReason: null, rejectedAt: '2099-02-01T09:00:00Z', rejectNotice: { state: 'due', dueAt: '2099-02-02T09:00:00Z' } },
    ] },
    '/api/pa-returns?federalReturnId=ret-1': {
      paReturns: [{
        id: 'pa-1', federalReturnId: 'ret-1', taxYear: 2025, status: 'draft',
        input: { taxYear: 2025, compensationIncome: 38000, paWithholding: 1100, paResidentCredit: 0, federalEarnedIncomeCredit: 0, taxForgiveness: { eligibilityIncomeDollars: 38000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 } },
        result: { estimateOnly: true, taxYear: 2025, pennsylvania: { income: { totalPAIncome: 38000 }, paStateTax: 1167, paFlatTaxRate: 0.0307, paResidentCredit: 0, credits: { paTaxForgiveness: 0, workingPennsylvaniansTaxCredit: 0, totalCredits: 0, forgivenessPct: 0 }, taxAfterCredits: 1167, paWithholding: 1100, estimatedPayments: 0, totalPayments: 1100, refund: -67 }, citations: [], notice: 'A draft for practice.' },
      }],
    },
    '/api/intake/volunteers': { volunteers: [{ id: 'v1', username: 'demo.preparer', qualified: true }, { id: 'v2', username: 'lapsed.preparer', qualified: false }] },
    '/api/intake/queue': {
      sessions: [
        {
          id: 'in-1', taxYear: 2025, primaryFirstName: 'Pat', primaryLastName: 'Practice-Single', filingStatus: 'single', state: 'PA',
          practice: true, scenario: 'Single filer in Pennsylvania.', income: { wages: 38000, interest: 0, otherIncome: 0 },
          prefill: { taxpayer: { ssn: '900-70-0101', age: 40 }, spouse: null, dependents: [], address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' } },
          returnId: null, returnStatus: null,
        },
        {
          id: 'in-2', taxYear: 2025, primaryFirstName: 'Jordan', primaryLastName: 'Practice-Family', filingStatus: 'married_joint', state: 'OH',
          practice: true, scenario: 'Married couple with two children in Ohio.', income: { wages: 52000, interest: 120, otherIncome: 0 },
          prefill: {
            taxpayer: { ssn: '900-70-0201', age: 34 },
            spouse: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 },
            dependents: [{ firstName: 'Robin', lastName: 'Practice-Family', ssn: '900-70-0203', age: 8, relationship: 'child' }],
            address: { street: '2 Practice Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
          },
          returnId: null, returnStatus: null,
        },
      ],
    },
    '/api/intake/in-1': { session: { taxYear: 2025, primaryFirstName: 'Pat', primaryLastName: 'Practice-Single', maritalStatusDec31: 'single', metadata: { dependents: 0, income: { wages: 38000, interest: 0, otherIncome: 0 } } } },
    '/api/intake/in-9': { session: { primaryFirstName: 'Jordan', primaryLastName: 'Practice-Family', maritalStatusDec31: 'single', metadata: { dependents: 1, income: { wages: 52000, interest: 120, otherIncome: 0 } } } },
    '/api/diy/returns/ret-1/self-select-pin': { taxpayerSigned: false, spouseRequired: false, spouseSigned: false, readyToQueue: false, missing: ['diy_self_select_pin'] },
    '/api/notifications': { notifications: [] },
    '/api/notifications?locale=en': { notifications: [] },
    '/api/returns/ret-1': {
      return: {
        id: 'ret-1', intakeSessionId: 'in-9', filingStatus: 'married_joint', taxYear: 2025, efileStatus: 'draft', adjustedGrossIncome: 5300000, taxableIncome: 2800000,
        totalTax: 280000, refundAmount: 0,
        form1040Data: {
          taxpayerInfo: { firstName: 'Jordan', lastName: 'Practice-Family', ssn: '900-70-0201', age: 34 },
          spouseInfo: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 },
          address: { street: '2 Practice Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
          dependents: [{}],
        },
      },
    },
    '/api/returns/ret-1/client-questions': {
      questions: {
        taxYear: 2026, calculated: true, asksAboutRefundedCredits: true, refundedPart: 7400, viewer: 'taxpayer',
        signers: [{ role: 'taxpayer', answeredAt: null, accountLinked: true }, { role: 'spouse', answeredAt: null, accountLinked: true }],
      },
    },
    '/api/ret-1/readiness': { ready: false, missing: ['taxpayer_advice', 'taxpayer_signature'] },
    '/api/form8879/ret-1': {
      viewer: 'taxpayer',
      form8879: { status: 'pending_taxpayer', taxpayerSigned: false, spouseRequired: true, spouseSigned: false, eroAttested: false },
    },
  };
  return byUrl;
});

vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code: string;
    status: number;
    fields: Array<{ field: string; message: string }> = [];
    constructor(message: string, code = 'x', status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }
  const get = vi.fn(async (url: string) => {
    (globalThis as { __urls?: string[] }).__urls?.push(url);
    if (url === '/api/auth/me') {
      return { user: { id: 'u1', username: 'demo.user', role: me.role, tenantId: 'demo-practice-site' } };
    }
    return fixtures[url] ?? {};
  });
  const post = vi.fn(async (url: string) => {
    if (url === '/api/diy/returns') {
      return { return: (fixtures['/api/returns/ret-1'] as { return: unknown }).return };
    }
    return {};
  });
  return {
    api: { get, post, put: vi.fn(async () => ({})), patch: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.'),
  };
});

import { HelmetProvider } from 'react-helmet-async';
import App from '../../source/App';
import { RouterProvider } from '../../source/lib/router';
import { AuthProvider } from '../../source/lib/auth';
import { LanguageProvider } from '../../source/lib/i18n';
import { ToastProvider } from '../../source/components/ui-lite';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const PAGES: ReadonlyArray<{ path: string; role: string }> = [
  { path: '/login', role: 'taxpayer' },
  { path: '/initial-admin', role: 'taxpayer' },
  { path: '/join', role: 'taxpayer' },
  { path: '/invite', role: 'admin' },
  { path: '/accessibility', role: 'taxpayer' },
  { path: '/help', role: 'taxpayer' },
  { path: '/dashboard', role: 'taxpayer' },
  { path: '/intake', role: 'taxpayer' },
  { path: '/documents', role: 'taxpayer' },
  { path: '/calculator', role: 'vita_preparer' },
  { path: '/pa-estimate', role: 'vita_preparer' },
  { path: '/consent-to-use', role: 'taxpayer' },
  { path: '/consent-to-disclose', role: 'taxpayer' },
  { path: '/quality-review', role: 'vita_quality_reviewer' },
  { path: '/site-admin', role: 'vita_site_coordinator' },
  { path: '/onboarding', role: 'vita_site_coordinator' },
  { path: '/efile', role: 'vita_preparer' },
  { path: '/counselor', role: 'vita_preparer' },
  { path: '/chat', role: 'taxpayer' },
  { path: '/knowledge', role: 'vita_preparer' },
  { path: '/eitc-reference', role: 'taxpayer' },
  { path: '/post-filing', role: 'vita_site_coordinator' },
  { path: '/admin/rules', role: 'admin' },
  { path: '/prepare', role: 'vita_preparer' },
  { path: '/carryforward', role: 'vita_preparer' },
  { path: '/pa-return/ret-1', role: 'vita_preparer' },
  { path: '/assign', role: 'vita_site_coordinator' },
  { path: '/prepare/in-1', role: 'vita_preparer' },
  { path: '/prepare/in-2', role: 'vita_preparer' },
  { path: '/diy/in-1', role: 'taxpayer' },
  { path: '/review/ret-1', role: 'vita_quality_reviewer' },
  { path: '/form8879/ret-1', role: 'taxpayer' },
  { path: '/client-questions/ret-1', role: 'taxpayer' },
  { path: '/form8879/ret-1', role: 'vita_site_coordinator' },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  document.documentElement.lang = 'en';
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderPage(path: string, role: string) {
  (globalThis as { __urls?: string[] }).__urls = [];
  try {
    await renderPageInner(path, role);
  } finally {
    if (process.env.A11Y_DEBUG) console.log('URLS', path, JSON.stringify((globalThis as { __urls?: string[] }).__urls));
  }
}

async function renderPageInner(path: string, role: string) {
  me.role = role;
  window.location.hash = `#${path}`;
  await act(async () => {
    root.render(
      React.createElement(
        HelmetProvider,
        null,
        React.createElement(
          RouterProvider,
          null,
          React.createElement(
            LanguageProvider,
            null,
            React.createElement(AuthProvider, null, React.createElement(ToastProvider, null, React.createElement(App))),
          ),
        ),
      ),
    );
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

describe('every page has no WCAG 2.2 AA violation that axe can find without layout', () => {
  PAGES.forEach(({ path, role }) => {
    it(`${path} as ${role}`, async () => {
      await renderPage(path, role);
      expect(container.textContent?.trim().length ?? 0).toBeGreaterThan(0);
      const results = await axe.run(container, {
        runOnly: { type: 'tag', values: WCAG_TAGS },
        rules: { 'color-contrast': { enabled: false } },
      });
      const summary = results.violations.map(v => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`);
      expect(summary).toEqual([]);
    });
  });

  it('flags a known violation, so a clean result means something', async () => {
    container.innerHTML = '<main><h1>Test</h1><input type="text"><button></button><img src="x.png"></main>';
    const results = await axe.run(container, { runOnly: { type: 'tag', values: WCAG_TAGS } });
    const ids = results.violations.map(v => v.id);
    expect(ids).toEqual(expect.arrayContaining(['label', 'button-name', 'image-alt']));
  });

  it('covers every page the app declares', () => {
    const source = readFileSync(path.resolve(process.cwd(), 'source/App.tsx'), 'utf8');
    // Route table keys look like  '/dashboard': ...  or  '/admin/rules': ...
    const declared = Array.from(source.matchAll(/^\s+'(\/[a-z/-]+)':/gm)).map(match => match[1]);
    expect(declared.length).toBeGreaterThan(0);
    declared.forEach(route => expect(PAGES.map(p => p.path)).toContain(route));
  });

  it('sets the page language in the HTML shell', () => {
    const shell = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    expect(shell).toMatch(/<html lang="en">/);
  });
});
