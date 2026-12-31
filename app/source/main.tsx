import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import App from './App';
import { RouterProvider } from './lib/router';
import { AuthProvider } from './lib/auth';
import { LanguageProvider } from './lib/i18n';
import { ToastProvider } from './components/ui-lite';
import ErrorBoundary from './components/ErrorBoundary';
import { assertNoFtiPersistence } from './lib/secureStorage';
import './components/ui-lite/ui-lite.css';

// FTI guard: in development, verify we have not persisted anything client-side.
if (import.meta.env.DEV) {
  assertNoFtiPersistence({ throwOnViolation: false });
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root was not found.');
}

createRoot(container).render(
  <StrictMode>
    <HelmetProvider>
      <RouterProvider>
        <LanguageProvider>
          <AuthProvider>
            <ToastProvider>
              <ErrorBoundary>
                <App />
              </ErrorBoundary>
            </ToastProvider>
          </AuthProvider>
        </LanguageProvider>
      </RouterProvider>
    </HelmetProvider>
  </StrictMode>,
);
