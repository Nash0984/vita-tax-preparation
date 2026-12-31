// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import { RouterProvider } from '../../source/lib/router';
import { LanguageProvider } from '../../source/lib/i18n';
import { AuthProvider } from '../../source/lib/auth';
import { ToastProvider } from '../../source/components/ui-lite';
import Layout from '../../source/components/Layout';

vi.mock('../../source/lib/api', () => ({
  api: {
    get: vi.fn(async (url: string) =>
      url === '/api/auth/me'
        ? { user: { id: 'u1', username: 'taxpayer1', role: 'taxpayer', tenantId: 'demo' } }
        : {},
    ),
    post: vi.fn(async () => ({})),
  },
  ApiError: class ApiError extends Error {},
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'Error'),
}));

describe('bilingual English/Spanish UI', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.clear();
  });

  it('defaults to English, toggles to Spanish, updates html lang, and toggles back', async () => {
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
              React.createElement(
                AuthProvider,
                null,
                React.createElement(
                  ToastProvider,
                  null,
                  React.createElement(Layout, null, React.createElement('h1', null, 'Home')),
                ),
              ),
            ),
          ),
        ),
      );
    });

    expect(document.documentElement.lang).toBe('en');
    expect(container.textContent).toContain('My taxes');

    const toSpanish = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Español',
    );
    expect(toSpanish).toBeTruthy();

    await act(async () => {
      toSpanish?.click();
    });

    expect(document.documentElement.lang).toBe('es');
    expect(container.textContent).toContain('Mis impuestos');
    expect(window.localStorage.getItem('vita_locale')).toBe('es');

    const toEnglish = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'English',
    );
    expect(toEnglish).toBeTruthy();

    await act(async () => {
      toEnglish?.click();
    });

    expect(document.documentElement.lang).toBe('en');
    expect(container.textContent).toContain('My taxes');
  });
});
