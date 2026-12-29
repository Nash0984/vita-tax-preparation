/**
 * auth.tsx
 *
 * Authentication context backed entirely by the server session (httpOnly
 * cookie). We never persist the user or any token in client storage; on load
 * we ask the server who we are via GET /api/auth/me.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { api, ApiError } from './api';

export type UserRole =
  | 'taxpayer'
  | 'vita_preparer'
  | 'vita_quality_reviewer'
  | 'vita_site_coordinator'
  | 'admin'
  | string;

export interface AuthUser {
  id?: string | number;
  username?: string;
  displayName?: string;
  role?: UserRole;
  tenantId?: string | number;
  [key: string]: unknown;
}

interface MeResponse {
  user?: AuthUser;
  // Some APIs return the user at the top level; handle both defensively.
  role?: UserRole;
  username?: string;
}

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeUser(
  data: MeResponse | AuthUser | null | undefined,
): AuthUser | null {
  if (!data || typeof data !== 'object') return null;
  if ('user' in data && data.user && typeof data.user === 'object') {
    return data.user as AuthUser;
  }
  // Top-level shape.
  const maybe = data as AuthUser;
  if (maybe.username || maybe.role || maybe.id !== undefined) {
    return maybe;
  }
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get<MeResponse>('/api/auth/me');
      setUser(normalizeUser(data));
    } catch (err) {
      // 401 simply means signed out; other errors also mean no user.
      if (!(err instanceof ApiError)) {
        // Non-API error (network). Still treat as signed out but do not crash.
      }
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(
    async (username: string, password: string) => {
      let data: MeResponse | AuthUser | null;
      try {
        data = await api.post<MeResponse>('/api/auth/login', {
          username,
          password,
        });
      } catch (err) {
        // Staff finish signing in with a passkey. The password step opens a
        // pending sign-in that only the passkey routes accept.
        if (!(err instanceof ApiError) || err.status !== 401) throw err;
        if (err.code === 'MFA_REQUIRED') {
          const optionsJSON = await api.get<PublicKeyCredentialRequestOptionsJSON>(
            '/api/auth/mfa/authentication/options',
          );
          const { startAuthentication } = await import('@simplewebauthn/browser');
          const assertion = await startAuthentication({ optionsJSON });
          data = await api.post<MeResponse>(
            '/api/auth/mfa/authentication/verify',
            assertion,
          );
        } else if (err.code === 'MFA_ENROLLMENT_REQUIRED') {
          const optionsJSON =
            await api.get<PublicKeyCredentialCreationOptionsJSON>(
              '/api/auth/mfa/registration/options',
            );
          const { startRegistration } = await import('@simplewebauthn/browser');
          const attestation = await startRegistration({ optionsJSON });
          await api.post('/api/auth/mfa/registration/verify', attestation);
          data = null;
        } else {
          throw err;
        }
      }
      const normalized = normalizeUser(data);
      if (normalized) {
        setUser(normalized);
      } else {
        // Login succeeded but body did not include the user; ask the server.
        await refresh();
      }
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, login, logout, refresh }),
    [user, loading, login, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}

/** True when the user's role matches one of the allowed roles. */
export function hasRole(user: AuthUser | null, roles: UserRole[]): boolean {
  if (!user || !user.role) return false;
  return roles.includes(user.role);
}
