/**
 * router.tsx
 *
 * A tiny hash-based router. We use the URL hash (e.g. #/dashboard) so the app
 * works as a static bundle without server-side route configuration.
 *
 * No third-party routing library is used.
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

function readHashPath(): string {
  const raw = window.location.hash || '#/';
  const path = raw.startsWith('#') ? raw.slice(1) : raw;
  return path.startsWith('/') ? path : `/${path}`;
}

export interface RouterValue {
  path: string;
  navigate: (to: string, opts?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouterValue | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState<string>(() => readHashPath());

  useEffect(() => {
    const onHashChange = () => setPath(readHashPath());
    window.addEventListener('hashchange', onHashChange);
    // Normalize an empty hash to #/ on first load.
    if (!window.location.hash) {
      window.location.hash = '#/';
    }
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const normalized = to.startsWith('/') ? to : `/${to}`;
    const target = `#${normalized}`;
    if (opts?.replace) {
      const url = window.location.pathname + window.location.search + target;
      window.history.replaceState(null, '', url);
      setPath(normalized);
    } else {
      window.location.hash = target;
    }
  }, []);

  const value = useMemo<RouterValue>(
    () => ({ path, navigate }),
    [path, navigate],
  );

  return (
    <RouterContext.Provider value={value}>{children}</RouterContext.Provider>
  );
}

export function useRouter(): RouterValue {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error('useRouter must be used within a RouterProvider');
  return ctx;
}

/** Parse a path like "/returns/42" against a pattern like "/returns/:id". */
export function matchPath(
  pattern: string,
  path: string,
): { params: Record<string, string> } | null {
  const cleanPath = path.split('?')[0];
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = cleanPath.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i++) {
    const p = patternParts[i];
    const actual = pathParts[i];
    if (p.startsWith(':')) {
      params[p.slice(1)] = decodeURIComponent(actual);
    } else if (p !== actual) {
      return null;
    }
  }
  return { params };
}

export interface LinkProps {
  to: string;
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  'aria-current'?: React.AriaAttributes['aria-current'];
}

export function Link({ to, children, className, style, onClick, ...rest }: LinkProps) {
  const { navigate } = useRouter();
  const normalized = to.startsWith('/') ? to : `/${to}`;
  return (
    <a
      href={`#${normalized}`}
      className={className}
      style={style}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        // Let modified clicks (new tab) behave normally.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(normalized);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
