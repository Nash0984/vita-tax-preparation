import type { ReactNode } from 'react';
import { Link, useRouter } from '../lib/router';
import { useAuth, hasRole } from '../lib/auth';
import { api } from '../lib/api';
import { Button } from './ui-lite';
import PracticeBanner, { useDemoStatus, type DemoPersonaOption } from './PracticeBanner';

function NavLink({ to, children }: { to: string; children: ReactNode }) {
  const { path } = useRouter();
  const active = path === to || path.startsWith(`${to}/`);
  return (
    <Link to={to} aria-current={active ? 'page' : undefined}>
      {children}
    </Link>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { user, logout, refresh } = useAuth();
  const { path, navigate } = useRouter();
  const demo = useDemoStatus();
  const isStaff = hasRole(user, [
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ]);

  async function switchPersona(persona: DemoPersonaOption) {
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
  }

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
      <PracticeBanner
        currentUsername={user?.username ?? null}
        onSwitchPersona={user ? switchPersona : undefined}
      />
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/" className="app-brand">
            VITA Tax Filing
          </Link>
          <nav className="app-nav" aria-label="Main navigation">
            {user ? (
              <>
                <NavLink to="/dashboard">My taxes</NavLink>
                <NavLink to="/intake">Start return</NavLink>
                {isStaff ? <NavLink to="/prepare">Prepare returns</NavLink> : null}
                {hasRole(user, ['vita_preparer', 'vita_site_coordinator', 'admin']) ? (
                  <NavLink to="/carryforward">Returning clients</NavLink>
                ) : null}
                {isStaff ? (
                  <NavLink to="/quality-review">
                    Quality review and e-file
                  </NavLink>
                ) : null}
                <NavLink to="/documents">Documents</NavLink>
                {hasRole(user, ['taxpayer']) ? (
                  <>
                    <NavLink to="/consent-to-use">Consent to use</NavLink>
                    <NavLink to="/consent-to-disclose">
                      Consent to share
                    </NavLink>
                  </>
                ) : null}
                {hasRole(user, ['vita_site_coordinator', 'admin']) ? (
                  <NavLink to="/site-admin">Site coordinator dashboard</NavLink>
                ) : null}
                {hasRole(user, ['vita_site_coordinator', 'admin']) ? (
                  <NavLink to="/admin/rules">VITA tax rules</NavLink>
                ) : null}
                <NavLink to="/post-filing">Post-filing support</NavLink>
                <NavLink to="/help">Help</NavLink>
                <NavLink to="/accessibility">Accessibility</NavLink>
                <Button
                  variant="secondary"
                  onClick={async () => {
                    await logout();
                    navigate('/login');
                  }}
                >
                  Sign out
                </Button>
              </>
            ) : (
              <>
                <NavLink to="/help">Help</NavLink>
                <NavLink to="/accessibility">Accessibility</NavLink>
                {path === '/login' || path === '/' || path === '' ? null : <NavLink to="/login">Sign in</NavLink>}
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="app-main" id="main-content" tabIndex={-1}>
        {children}
      </main>
      <footer className="app-footer">
        <p>
          {demo.enabled
            ? 'VITA Tax Filing running in practice mode. Practice data only; do not enter real taxpayer information, and nothing is sent to the IRS.'
            : 'VITA Tax Filing is a free service. Your information is protected and is never stored on this device.'}
        </p>
        <p><a href="https://appliedpolicysystems.com/tools" target="_blank" rel="noopener noreferrer">Applied Policy Systems tools<span className="visually-hidden"> (opens in a new tab)</span></a></p>
      </footer>
    </div>
  );
}
