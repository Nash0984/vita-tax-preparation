import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Button } from './ui-lite';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/** Catch unexpected rendering errors and show a plain-language recovery message. */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Do not log error payloads or component trees that could reference taxpayer data.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="app-main" role="alert">
          <Alert tone="danger" title="Something went wrong">
            <p>This page could not load. Try reloading the page or going home.</p>
            <div className="row" style={{ marginTop: '0.75rem' }}>
              <Button onClick={() => window.location.reload()}>Reload page</Button>
              <a className="ui-btn ui-btn-secondary" href="#/dashboard">
                Go home
              </a>
            </div>
          </Alert>
        </div>
      );
    }
    return this.props.children;
  }
}
