// @vitest-environment jsdom
/**
 * DOM tests for VitaKnowledgeAssistant (/knowledge):
 * - Client-side SSN refusal before calling the server
 * - Submitting a filtered query and rendering grounded answer, [S1] card, and symbolic summary
 * - Coordinator-only sync button visibility and POST /api/vita/knowledge/sync call
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';

const authState = vi.hoisted(() => ({ role: 'vita_preparer' }));
const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../source/lib/api', () => {
  class ApiError extends Error {
    code = 'ERR';
    status = 400;
    fields: Array<{ field: string; message: string }> = [];
  }
  return {
    api: {
      get: apiMocks.get,
      post: apiMocks.post,
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
    ApiError,
    errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Request failed'),
  };
});

import VitaKnowledgeAssistant from '../../source/pages/VitaKnowledgeAssistant';
import { RouterProvider } from '../../source/lib/router';
import { AuthProvider } from '../../source/lib/auth';
import { ToastProvider } from '../../source/components/ui-lite';

function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('VitaKnowledgeAssistant', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    authState.role = 'vita_preparer';
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.get.mockImplementation(async (url: string) => {
      if (url === '/api/auth/me') {
        return {
          user: {
            id: 'u-1',
            username: 'prep.user',
            role: authState.role,
            tenantId: 'site-1',
          },
        };
      }
      if (url === '/api/vita/knowledge/status') {
        return {
          totalChunks: 42,
          embeddedChunks: 42,
          byJurisdiction: { US: 20, PA: 11, MD: 11 },
          byApprovalStatus: { approved: 30, unapproved_reference_candidate: 12 },
          embeddingConfigured: true,
          embeddingModel: 'gemini-embedding-2',
          generationConfigured: true,
          generationModel: 'gemini-helium',
          rulesJawnConfigured: true,
          rulesJawnSource: 'https://rules.example.gov',
        };
      }
      return {};
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function renderPage() {
    await act(async () => {
      root.render(
        React.createElement(
          HelmetProvider,
          null,
          React.createElement(
            RouterProvider,
            null,
            React.createElement(
              AuthProvider,
              null,
              React.createElement(
                ToastProvider,
                null,
                React.createElement(VitaKnowledgeAssistant),
              ),
            ),
          ),
        ),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it('blocks SSN input on the client without calling /ask', async () => {
    await renderPage();
    const input = container.querySelector('input')!;
    const form = container.querySelector('form')!;
    act(() => {
      setValue(input, 'Check 900-70-0001 please');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(apiMocks.post).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Remove Social Security numbers');
    expect(container.textContent).not.toContain('900-70-0001');
    expect(container.querySelectorAll('[role="status"]').length).toBe(0);
  });

  it('submits filtered query and renders cited answer, [S1] card, and rule check summary', async () => {
    apiMocks.post.mockResolvedValueOnce({
      status: 'verified_answer',
      answer: 'Pennsylvania applies a 3.07% flat tax rate. [S1]',
      evidence: [
        {
          label: 'S1',
          id: 'vkc-1',
          sourceKey: 'pa:flat-rate',
          corpusKind: 'policy_parameter',
          jurisdiction: 'PA',
          taxYear: 2025,
          approvalStatus: 'approved',
          pubCode: 'PA-40',
          title: 'PA-40 flat rate',
          sectionHeading: 'Tax rate',
          citation: '72 P.S. § 7302',
          ruleId: 'pa.income_tax.flat_rate',
          pageNumber: null,
          content: 'Pennsylvania uses a flat 3.07% tax rate.',
          sourceUrl: 'https://www.pa.gov/agencies/revenue',
          effectiveFrom: '2025-01-01',
          verifiedAt: '2026-12-27',
          score: 0.032,
          retrievalSources: ['pgvector', 'fts', 'rules-jawn'],
        },
      ],
      retrievalMode: 'hybrid_pgvector_fts',
      rulesJawnIncluded: true,
      symbolicVerification: {
        engine: 'rules-jawn',
        ruleId: 'pa.tax_pa40.flat_rate',
        releaseVersion: '2026.12',
        status: 'resolved',
        value: 0.0307,
        z3Requested: true,
        z3Checked: true,
        z3Status: 'verified',
        jsAgreement: true,
        proofChecked: true,
        rulesApplied: ['pa.tax_pa40.flat_rate'],
        unsatCore: [],
        counterfactuals: [],
        attestedQuotes: [],
      },
      explanationGate: {
        allowed: true,
        checked: ['quoteHashes'],
        notChecked: [],
      },
      verification: {
        passed: true,
        checkedFigures: ['3.07%'],
        unverifiedFigures: [],
        unknownCitations: [],
        failedQuotes: [],
        uncitedSentenceCount: 0,
        citationCount: 1,
      },
      generationModel: 'gemini-helium',
      embeddingModel: 'gemini-embedding-2',
    });

    await renderPage();
    expect(container.textContent).not.toContain('Sync rules and vectors');

    const input = container.querySelector('input')!;
    const selects = container.querySelectorAll('select');
    const form = container.querySelector('form')!;
    await act(async () => {
      setValue(input, 'What is the PA-40 flat rate?');
      setValue(selects[0]!, 'PA');
      setValue(selects[1]!, '2025');
      setValue(selects[2]!, 'approved');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(apiMocks.post).toHaveBeenCalledWith('/api/vita/knowledge/ask', {
      question: 'What is the PA-40 flat rate?',
      jurisdiction: 'PA',
      taxYear: 2025,
      approvalStatus: 'approved',
      limit: 8,
    });
    expect(container.textContent).toContain('Cited answer');
    expect(container.textContent).toContain('[S1] PA-40 flat rate');
    expect(container.textContent).toContain('Z3 proof checked');
    expect(container.textContent).toContain('Explanation gate: passed');
  });

  it('shows sync button for site coordinators and posts to /sync', async () => {
    authState.role = 'vita_site_coordinator';
    apiMocks.post.mockResolvedValueOnce({
      upsertedChunks: 42,
      rulesJawnChunksAdded: 2,
      embeddingsReused: 40,
      embeddingsGenerated: 2,
      totalChunks: 42,
      embeddedChunks: 42,
    });
    await renderPage();
    const syncButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sync rules and vectors'),
    );
    expect(syncButton).toBeTruthy();
    await act(async () => {
      syncButton!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(apiMocks.post).toHaveBeenCalledWith('/api/vita/knowledge/sync', {});
    expect(container.textContent).toContain('Saved 42 chunks');
  });
});
