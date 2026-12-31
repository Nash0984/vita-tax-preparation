import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useRouter } from '../lib/router';
import { useAuth, hasRole } from '../lib/auth';
import { api, errorMessage } from '../lib/api';
import { Button, useToast } from './ui-lite';
import PracticeBanner, { useDemoStatus, type DemoPersonaOption } from './PracticeBanner';

function getPathname(path: string): string {
  return path.split('?')[0] || '/';
}

function NavLink({
  to,
  children,
  onNavigate,
}: {
  to: string;
  children: ReactNode;
  onNavigate?: () => void;
}) {
  const { path } = useRouter();
  const pathname = getPathname(path);
  const active = pathname === to || pathname.startsWith(`${to}/`);
  return (
    <Link to={to} aria-current={active ? 'page' : undefined} onClick={onNavigate}>
      {children}
    </Link>
  );
}

function BrandMark() {
  return (
    <span className="app-brand-mark" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    </span>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { user, logout, refresh } = useAuth();
  const { path, navigate } = useRouter();
  const toast = useToast();
  const demo = useDemoStatus();
  const pathname = getPathname(path);
  const initialMountRef = useRef(true);
  const mainRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const [routeAnnouncement, setRouteAnnouncement] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const isStaff = hasRole(user, [
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ]);

  useEffect(() => {
    setMenuOpen(false);
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }
    window.scrollTo?.(0, 0);
    const frameId = requestAnimationFrame(() => {
      const heading = mainRef.current?.querySelector('h1');
      const label = heading?.textContent?.trim() || document.title || 'Page loaded';
      setRouteAnnouncement(label);
      if (heading instanceof HTMLElement) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      } else {
        mainRef.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frameId);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  async function switchPersona(persona: DemoPersonaOption) {
    try {
      await api.post('/api/auth/demo/sign-in', { persona: persona.key });
      await refresh();
      const target =
        persona.role === 'taxpayer'
          ? '/dashboard'
          : persona.key === 'reviewer'
            ? '/quality-review'
            : persona.key === 'coordinator'
              ? '/site-admin'
              : '/prepare';
      navigate(target);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="app-shell">
      {/* The app uses hash routes, so "#main-content" alone would open a
          page named main-content. Move focus to the main area instead. */}
      <a
        href="#main-content"
        className="skip-link"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to main content
      </a>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {routeAnnouncement}
      </div>
      <PracticeBanner
        currentUsername={user?.username ?? null}
        onSwitchPersona={user ? switchPersona : undefined}
      />
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/" className="app-brand" onClick={closeMenu}>
            <BrandMark />
            <span className="app-brand-text">
              <span>VITA Tax Filing</span>
              <span className="app-brand-sub">Free Volunteer Assistance</span>
            </span>
          </Link>
          <button
            ref={menuButtonRef}
            type="button"
            className="app-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="primary-nav"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              {menuOpen ? (
                <>
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="18" y1="6" x2="6" y2="18" />
                </>
              ) : (
                <>
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </>
              )}
            </svg>
            <span>{menuOpen ? 'Close' : 'Menu'}</span>
          </button>
          <nav
            id="primary-nav"
            className={`app-nav${menuOpen ? ' is-open' : ''}`}
            aria-label="Main navigation"
          >
            <ul className="app-nav-list">
              {user ? (
                <>
                  <li><NavLink to="/dashboard" onNavigate={closeMenu}>My taxes</NavLink></li>
                  <li><NavLink to="/intake" onNavigate={closeMenu}>Start return</NavLink></li>
                  {isStaff ? <li><NavLink to="/prepare" onNavigate={closeMenu}>Prepare returns</NavLink></li> : null}
                  {hasRole(user, ['vita_preparer', 'vita_site_coordinator', 'admin']) ? (
                    <li><NavLink to="/carryforward" onNavigate={closeMenu}>Returning clients</NavLink></li>
                  ) : null}
                  {isStaff ? (
                    <li>
                      <NavLink to="/quality-review" onNavigate={closeMenu}>
                        Quality review
                      </NavLink>
                    </li>
                  ) : null}
                  <li><NavLink to="/documents" onNavigate={closeMenu}>Documents</NavLink></li>
                  {hasRole(user, ['taxpayer']) ? (
                    <>
                      <li><NavLink to="/consent-to-use" onNavigate={closeMenu}>Consent to use</NavLink></li>
                      <li>
                        <NavLink to="/consent-to-disclose" onNavigate={closeMenu}>
                          Consent to share
                        </NavLink>
                      </li>
                    </>
                  ) : null}
                  {hasRole(user, ['vita_site_coordinator', 'admin']) ? (
                    <li><NavLink to="/site-admin" onNavigate={closeMenu}>Site admin</NavLink></li>
                  ) : null}
                  {hasRole(user, ['vita_site_coordinator', 'admin']) ? (
                    <li><NavLink to="/admin/rules" onNavigate={closeMenu}>Tax rules</NavLink></li>
                  ) : null}
                  <li><NavLink to="/post-filing" onNavigate={closeMenu}>Post-filing</NavLink></li>
                  <li><NavLink to="/help" onNavigate={closeMenu}>Help</NavLink></li>
                  <li><NavLink to="/accessibility" onNavigate={closeMenu}>Accessibility</NavLink></li>
                  <li>
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        closeMenu();
                        await logout();
                        navigate('/login');
                      }}
                    >
                      Sign out
                    </Button>
                  </li>
                </>
              ) : (
                <>
                  <li><NavLink to="/help" onNavigate={closeMenu}>Help</NavLink></li>
                  <li><NavLink to="/accessibility" onNavigate={closeMenu}>Accessibility</NavLink></li>
                  {pathname === '/login' || pathname === '/' || pathname === '' ? null : (
                    <li><NavLink to="/login" onNavigate={closeMenu}>Sign in</NavLink></li>
                  )}
                </>
              )}
            </ul>
          </nav>
        </div>
      </header>
      <main className="app-main" id="main-content" tabIndex={-1} ref={mainRef}>
        {children}
      </main>
      <footer className="app-footer">
        <div className="app-footer-inner">
          <p>
            {demo.enabled
              ? 'VITA Tax Filing running in practice mode. Practice data only; do not enter real taxpayer information, and nothing is sent to the IRS.'
              : 'VITA Tax Filing cannot send returns to the IRS or a state yet. Do not enter real taxpayer information.'}
          </p>
          <p>
            <a href="https://appliedpolicysystems.com/tools" target="_blank" rel="noopener noreferrer">
              Applied Policy Systems tools
              <span className="visually-hidden"> (opens in a new tab)</span>
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
