import {useEffect, useState} from 'react';
import {api} from './api';

/** Rule numbers from GET /api/auth/password-policy. */
export interface PasswordPolicy {
  minimumLength: number;
  maximumLength: number;
  defaultMinimumLength: number;
  hardFloor: number;
  ceiling: number;
}

export interface PasswordPolicyState {
  /** Null until the server answers, or when the request failed. */
  policy: PasswordPolicy | null;
  loading: boolean;
}

/**
 * Reads the current password rule for form hints. The server enforces the
 * rule at every password check, so a failed read only removes the hint: the
 * form stays usable and the server still rejects a short password.
 */
export function usePasswordPolicy(): PasswordPolicyState {
  const [state, setState] = useState<PasswordPolicyState>({
    policy: null,
    loading: true,
  });

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const policy = await api.get<PasswordPolicy>(
          '/api/auth/password-policy',
          {signal: controller.signal},
        );
        setState({policy, loading: false});
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }
        setState({policy: null, loading: false});
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  return state;
}
