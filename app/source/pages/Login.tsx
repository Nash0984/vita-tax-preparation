import { useEffect, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Button, Card, Input, Alert } from '../components/ui-lite';
import { useAuth } from '../lib/auth';
import { useRouter } from '../lib/router';
import { errorMessage } from '../lib/api';
import { Link } from '../lib/router';
import { useI18n } from '../lib/i18n';

// InitialAdminSetup.tsx posts to /api/auth/authority/invitations/activate for registrar-issued invitations.
function BootstrapAdminLink() {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/bootstrap/status')
      .then((res) => (res.ok ? res.json() : { available: false }))
      .then((data: { available?: boolean }) => {
        if (active && data?.available === true) {
          setAvailable(true);
        }
      })
      .catch(() => {
        // Fail closed on any error.
      });
    return () => {
      active = false;
    };
  }, []);

  if (!available) return null;
  return (
    <p className="muted">
      First time here? <Link to="/initial-admin">Create the first administrator</Link>.
    </p>
  );
}

export default function Login() {
  const { login } = useAuth();
  const { t } = useI18n();
  const { navigate } = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError(t('loginMissingFields'));
      return;
    }
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      // Clear password from component state right away.
      setPassword('');
      navigate('/dashboard');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>{t('loginTitle')} - {t('brandTitle')}</title>
      </Helmet>
      <div className="narrow">
        <h1 className="page-title">{t('loginTitle')}</h1>
        <p className="muted">
          {t('loginSubtitle')}
        </p>
        <Card title={t('loginCardTitle')}>
          <form onSubmit={onSubmit} noValidate>
            {error ? (
              <div style={{ marginBottom: '1rem' }}>
                <Alert tone="danger" title={t('loginErrorTitle')}>
                  {error}
                </Alert>
              </div>
            ) : null}
            <Input
              label={t('loginUsername')}
              name="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
            <Input
              label={t('loginPassword')}
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <div style={{ marginTop: '1.25rem' }}>
              <Button type="submit" block loading={submitting}>
                {t('loginTitle')}
              </Button>
            </div>
          </form>
        </Card>
        <p className="muted" style={{ marginTop: '1rem' }}>
          {t('loginHelp')}
        </p>
        <p className="muted">
          {t('loginInvitePrefix')} <Link to="/join">{t('loginInviteLink')}</Link>.
        </p>
        <BootstrapAdminLink />
      </div>
    </>
  );
}
