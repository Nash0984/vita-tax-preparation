// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import PostFilingDashboard from '../../source/pages/post-filing/Dashboard';
import PostFilingCaseDetail from '../../source/pages/post-filing/CaseDetail';

vi.mock('react-helmet-async', () => ({ Helmet: () => null }));

vi.mock('../../source/lib/auth', () => ({
  useAuth: vi.fn(() => ({ user: { id: 'u1', role: 'taxpayer' } })),
  hasRole: vi.fn((user, roles) => roles.includes(user?.role)),
}));

vi.mock('../../source/lib/post-filing', () => ({
  getCases: vi.fn(() => Promise.resolve({ cases: [] })),
  getReport: vi.fn(() => Promise.resolve(null)),
  getReadiness: vi.fn(() => Promise.resolve(null)),
  createCase: vi.fn(),
  getCaseDetail: vi.fn(() => Promise.resolve({
    case: {
      id: 'abc123456',
      returnId: '',
      taxpayerUserId: 'u1',
      category: 'identity_theft_fraud',
      status: 'waiting_for_taxpayer',
      priority: 'high',
      summary: 'Test case summary',
      languageCode: 'es',
      createdAt: '2025-01-01T12:00:00Z',
      updatedAt: '2025-01-02T12:00:00Z'
    },
    events: [
      { id: 'ev1', eventType: 'created', createdAt: '2025-01-01T12:00:00Z' }
    ],
    assignees: []
  })),
  updateCase: vi.fn(),
  addCaseNote: vi.fn(),
}));

// mock router
vi.mock('../../source/lib/router', () => ({
  useRouter: vi.fn(() => ({ navigate: vi.fn() })),
  Link: ({ children, to }: any) => React.createElement('a', { href: to }, children)
}));

describe('Post-Filing React DOM Interactions', () => {
  let container: HTMLDivElement;
  let root: any;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    document.body.removeChild(container);
  });

  it('renders Spanish dashboard, opens modal, restores focus on close', async () => {
    // Force navigator language to 'es'
    vi.stubGlobal('navigator', { language: 'es' });

    await act(async () => {
      root.render(React.createElement(PostFilingDashboard));
    });

    // Check Spanish empty state
    expect(container.textContent).toContain('No se encontraron casos activos.');

    // Find and focus the "Abrir Nuevo Caso" button
    const buttons = Array.from(container.querySelectorAll('button'));
    const openBtn = buttons.find(b => b.textContent === 'Abrir Nuevo Caso');
    expect(openBtn).toBeTruthy();
    
    openBtn!.focus();
    expect(document.activeElement).toBe(openBtn);

    // Click to open modal
    await act(async () => {
      openBtn!.click();
    });

    const modal = document.querySelector('.ui-modal');
    expect(modal).toBeTruthy();

    // Check modal labels are Spanish
    expect(modal!.textContent).toContain('Categoría');
    expect(modal!.textContent).toContain('ID de Declaración (Opcional)');

    // Select a category that requires a due date, e.g. 'irs_notice'
    const categorySelect = Array.from(modal!.querySelectorAll('select')).find(s => s.textContent?.includes('Aviso del IRS')) as HTMLSelectElement;
    await act(async () => {
      categorySelect.value = 'irs_notice';
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Now Due Date should appear
    expect(modal!.textContent).toContain('Fecha de Vencimiento');

    // Submit form empty to trigger validation
    const form = modal!.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    // Check live region for error
    const liveRegion = modal!.querySelector('[aria-live="assertive"]');
    expect(liveRegion!.textContent).toContain('Fecha de Vencimiento es requerida para este tipo.');

    // Find close button
    const closeBtn = Array.from(modal!.querySelectorAll('button')).find(b => b.textContent === 'Cancelar');
    await act(async () => {
      closeBtn!.click();
    });

    // Verify modal is gone and focus is restored
    expect(document.querySelector('.ui-modal')).toBeNull();
    expect(document.activeElement).toBe(openBtn);
  });

  it('renders Spanish case detail', async () => {
    await act(async () => {
      root.render(React.createElement(PostFilingCaseDetail, { id: 'abc123456' }));
    });

    // Case reference localized
    expect(container.textContent).toContain('Caso ABC12345');
    
    // Status translated
    expect(container.textContent).toContain('Acción Requerida');
    
    // Dates formatted (just check presence of '2025' or common parts since env timezones differ)
    expect(container.innerHTML).toContain('2025');
    const timeElements = container.querySelectorAll('time');
    expect(timeElements.length).toBeGreaterThan(0);
    expect(timeElements[0].getAttribute('datetime')).toBeTruthy();

    // Event localized
    expect(container.textContent).toContain('Caso Creado');

    // Note form labels
    expect(container.textContent).toContain('Mensaje');
    const noteBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Enviar Mensaje');
    expect(noteBtn).toBeTruthy();
  });
});
