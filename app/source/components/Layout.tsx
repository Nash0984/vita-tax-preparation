import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useRouter } from '../lib/router';
import { useAuth, hasRole } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { api, errorMessage } from '../lib/api';
import { Button, useToast } from './ui-lite';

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
  const { locale, setLocale, t } = useI18n();
  const { path, navigate } = useRouter();
  const toast = useToast();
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
        {t('skipToMain')}
      </a>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {routeAnnouncement}
      </div>
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/" className="app-brand" onClick={closeMenu}>
            <BrandMark />
            <span className="app-brand-text">
              <span>{t('brandTitle')}</span>
              <span className="app-brand-sub">{t('brandSub')}</span>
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
            <span>{menuOpen ? t('menuOpen') : t('menuClosed')}</span>
          </button>
          <nav
            id="primary-nav"
            className={`app-nav${menuOpen ? ' is-open' : ''}`}
            aria-label={t('mainNavLabel')}
          >
            <ul className="app-nav-list">
              {user ? (
                <>
                  <li><NavLink to="/dashboard" onNavigate={closeMenu}>{t('navDashboard')}</NavLink></li>
                  <li><NavLink to="/intake" onNavigate={closeMenu}>{t('navIntake')}</NavLink></li>
                  {isStaff ? <li><NavLink to="/prepare" onNavigate={closeMenu}>{t('navPrepare')}</NavLink></li> : null}
                  {hasRole(user, ['vita_preparer', 'vita_site_coordinator', 'admin']) ? (
                    <li><NavLink to="/carryforward" onNavigate={closeMenu}>{t('navCarryforward')}</NavLink></li>
                  ) : null}
                  {isStaff ? (
                    <li>
                      <NavLink to="/quality-review" onNavigate={closeMenu}>
                        {t('navQualityReview')}
                      </NavLink>
                    </li>
                  ) : null}
                  <li><NavLink to="/documents" onNavigate={closeMenu}>{t('navDocuments')}</NavLink></li>
                  {hasRole(user, ['taxpayer']) ? (
                    <>
                      <li><NavLink to="/consent-to-use" onNavigate={closeMenu}>{t('navConsentToUse')}</NavLink></li>
                      <li>
                        <NavLink to="/consent-to-disclose" onNavigate={closeMenu}>
                          {t('navConsentToDisclose')}
                        </NavLink>
                      </li>
                    </>
                  ) : null}
                  {hasRole(user, ['vita_site_coordinator', 'admin']) ? (
                    <li><NavLink to="/site-admin" onNavigate={closeMenu}>{t('navSiteAdmin')}</NavLink></li>
                  ) : null}
                  {hasRole(user, ['vita_site_coordinator', 'admin']) ? (
                    <li><NavLink to="/admin/rules" onNavigate={closeMenu}>{t('navTaxRules')}</NavLink></li>
                  ) : null}
                  {hasRole(user, ['admin']) ? (
                    <li><NavLink to="/invite" onNavigate={closeMenu}>{t('navInvite')}</NavLink></li>
                  ) : null}
                  <li><NavLink to="/post-filing" onNavigate={closeMenu}>{t('navPostFiling')}</NavLink></li>
                  <li><NavLink to="/knowledge" onNavigate={closeMenu}>{t('navKnowledge')}</NavLink></li>
                  <li><NavLink to="/help" onNavigate={closeMenu}>{t('navHelp')}</NavLink></li>
                  <li><NavLink to="/accessibility" onNavigate={closeMenu}>{t('navAccessibility')}</NavLink></li>
                  <li>
                    <Button
                      variant="secondary"
                      lang={locale === 'en' ? 'es' : 'en'}
                      aria-label={t('languageToggleAria')}
                      onClick={() => setLocale(locale === 'en' ? 'es' : 'en')}
                    >
                      {t('languageToggleLabel')}
                    </Button>
                  </li>
                  <li>
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        closeMenu();
                        await logout();
                        navigate('/login');
                      }}
                    >
                      {t('navSignOut')}
                    </Button>
                  </li>
                </>
              ) : (
                <>
                  <li><NavLink to="/help" onNavigate={closeMenu}>{t('navHelp')}</NavLink></li>
                  <li><NavLink to="/accessibility" onNavigate={closeMenu}>{t('navAccessibility')}</NavLink></li>
                  {pathname === '/login' || pathname === '/' || pathname === '' ? null : (
                    <li><NavLink to="/login" onNavigate={closeMenu}>{t('navSignIn')}</NavLink></li>
                  )}
                  <li>
                    <Button
                      variant="secondary"
                      lang={locale === 'en' ? 'es' : 'en'}
                      aria-label={t('languageToggleAria')}
                      onClick={() => setLocale(locale === 'en' ? 'es' : 'en')}
                    >
                      {t('languageToggleLabel')}
                    </Button>
                  </li>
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
            {t('footerNotice')}
          </p>
          <p>
            <a href="https://appliedpolicysystems.com/tools" target="_blank" rel="noopener noreferrer">
              {t('footerTools')}
              <span className="visually-hidden">{t('newTabHint')}</span>
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
