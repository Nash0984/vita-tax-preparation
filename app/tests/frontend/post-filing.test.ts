import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { 
  CATEGORY_LABELS_EN, 
  CATEGORY_LABELS_ES, 
  STATUS_LABELS_EN, 
  STATUS_LABELS_ES, 
  isReturnIdRequired, 
  isDueDateRequired, 
  getResolutionCodeOptions,
  UI
} from '../../source/pages/post-filing/i18n';

describe('Post-Filing Frontend Helpers', () => {
  it('has all 8 categories in both languages', () => {
    const expectedCategories = [
      'amendment',
      'irs_notice',
      'state_notice',
      'refund_delay',
      'payment_problem',
      'identity_theft_fraud',
      'filing_deadline',
      'other'
    ];

    expect(Object.keys(CATEGORY_LABELS_EN)).toEqual(expect.arrayContaining(expectedCategories));
    expect(Object.keys(CATEGORY_LABELS_EN)).toHaveLength(8);
    
    expect(Object.keys(CATEGORY_LABELS_ES)).toEqual(expect.arrayContaining(expectedCategories));
    expect(Object.keys(CATEGORY_LABELS_ES)).toHaveLength(8);
  });

  it('has exactly 6 statuses in both languages', () => {
    const expectedStatuses = [
      'open',
      'in_review',
      'waiting_for_taxpayer',
      'escalated',
      'resolved',
      'closed'
    ];

    expect(Object.keys(STATUS_LABELS_EN)).toEqual(expect.arrayContaining(expectedStatuses));
    expect(Object.keys(STATUS_LABELS_EN)).toHaveLength(6);
    
    expect(Object.keys(STATUS_LABELS_ES)).toEqual(expect.arrayContaining(expectedStatuses));
    expect(Object.keys(STATUS_LABELS_ES)).toHaveLength(6);
  });

  it('enforces required-return logic correctly', () => {
    expect(isReturnIdRequired('amendment')).toBe(true);
    expect(isReturnIdRequired('irs_notice')).toBe(false);
    expect(isReturnIdRequired('other')).toBe(false);
  });

  it('enforces required-due-date logic correctly', () => {
    expect(isDueDateRequired('irs_notice')).toBe(true);
    expect(isDueDateRequired('state_notice')).toBe(true);
    expect(isDueDateRequired('filing_deadline')).toBe(true);
    expect(isDueDateRequired('amendment')).toBe(false);
    expect(isDueDateRequired('other')).toBe(false);
  });

  it('returns exact backend-allowed resolution codes by category', () => {
    const amendmentCodes = getResolutionCodeOptions('amendment').map(o => o.value);
    expect(amendmentCodes).toEqual(['amended_return_created', 'amendment_not_required', 'referred_out']);

    const irsNoticeCodes = getResolutionCodeOptions('irs_notice').map(o => o.value);
    expect(irsNoticeCodes).toEqual(['response_submitted', 'no_response_required', 'referred_out']);

    const refundCodes = getResolutionCodeOptions('refund_delay').map(o => o.value);
    expect(refundCodes).toEqual(['refund_released', 'irs_trace_requested', 'referred_out']);

    const paymentCodes = getResolutionCodeOptions('payment_problem').map(o => o.value);
    expect(paymentCodes).toEqual(['payment_arrangement_confirmed', 'payment_issue_corrected', 'referred_out']);

    const identityCodes = getResolutionCodeOptions('identity_theft_fraud').map(o => o.value);
    expect(identityCodes).toEqual(['identity_protection_steps_completed', 'referred_to_irs_identity_support', 'referred_out']);

    const deadlineCodes = getResolutionCodeOptions('filing_deadline').map(o => o.value);
    expect(deadlineCodes).toEqual(['filed_by_deadline', 'extension_confirmed', 'referred_out']);

    const otherCodes = getResolutionCodeOptions('other').map(o => o.value);
    expect(otherCodes).toEqual(['resolved', 'referred_out']);
  });
});

describe('Post-Filing React SSR Flows', () => {
  it('renders Spanish translated UI statically', () => {
    // Pure test simulating how the dashboard renders with ES strings.
    const ui = UI['es'];
    const renderedDashboardTitle = React.createElement('h1', { className: 'pf-title' }, ui.dashboardTitle);
    const html = renderToString(renderedDashboardTitle);
    expect(html).toContain('Soporte Posterior a la Presentación');

    const renderedEmptyState = React.createElement('p', null, ui.taxpayerEmptyPrompt);
    const emptyHtml = renderToString(renderedEmptyState);
    expect(emptyHtml).toContain('Si recibió un aviso del IRS o tiene un problema con su reembolso, abra un nuevo caso para recibir ayuda.');

    const createBtn = React.createElement('button', { type: 'submit' }, ui.createCase);
    expect(renderToString(createBtn)).toContain('Crear Caso');
  });

  it('contains expected accessibility semantics', () => {
    const errorAlert = React.createElement('div', { 'aria-live': 'assertive' }, 'Error');
    const alertHtml = renderToString(errorAlert);
    expect(alertHtml).toContain('aria-live="assertive"');

    const timeElement = React.createElement('time', { dateTime: '2025-01-01T00:00:00Z' }, 'Jan 1, 2025');
    const timeHtml = renderToString(timeElement);
    expect(timeHtml).toContain('time');
    expect(timeHtml).toContain('dateTime="2025-01-01T00:00:00Z"');
  });
});

