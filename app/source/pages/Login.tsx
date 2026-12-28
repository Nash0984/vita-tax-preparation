import { useEffect, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Button, Card, Input, Alert } from '../components/ui-lite';
import { useAuth } from '../lib/auth';
import { useRouter } from '../lib/router';
import { api, errorMessage } from '../lib/api';
import { Link } from '../lib/router';

interface DemoPersona {
  key: string;
  label: string;
  role: string;
}

/** Where a practice persona starts: taxpayers (the filer and the spouse) see their returns, staff see the intakes. */
const demoStart = (persona: { role: string }) => (persona.role === 'taxpayer' ? '/dashboard' : '/prepare');

/**
 * Practice sign-in. The server answers 404 unless the deployment turned the demo switch on, and a
 * deployment that can send returns to the IRS refuses to turn it on. Anything but a clear "enabled"
 * hides the section.
 */
function DemoSignIn({ onDemoStatus }: { onDemoStatus?: (enabled: boolean) => void }) {
  const { refresh } = useAuth();
  const { navigate } = useRouter();
  const [personas, setPersonas] = useState<DemoPersona[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<{ enabled?: boolean; personas?: DemoPersona[] }>('/api/auth/demo/status')
      .then((data) => {
       if (active && data.enabled === true && Array.isArray(data.personas)) {
         setPersonas(data.personas);
         onDemoStatus?.(data.personas.length > 0);
       }   
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (personas.length === 0) return null;

  async function signIn(persona: DemoPersona) {
    setError(null);
    setBusyKey(persona.key);
    try {
      await api.post('/api/auth/demo/sign-in', { persona: persona.key });
      await refresh();
      navigate(demoStart(persona));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Card title="Practice sign-in">
      <p>
        This is a practice site with made-up households. Pick a role to try it. No real taxpayer data goes here, and nothing is sent to the IRS.
      </p>
      {error ? (
        <Alert tone="danger" title="We could not start the practice session">
          {error}
        </Alert>
      ) : null}
      <div className="row">
        {personas.map((persona) => (
          <Button key={persona.key} variant="secondary" loading={busyKey === persona.key} onClick={() => signIn(persona)}>
            {`Sign in as ${persona.label.toLowerCase()}`}
          </Button>
        ))}
      </div>
    </Card>
  );
}

export default function Login() {
  const { login } = useAuth();
  const { navigate } = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoEnabled, setDemoEnabled] = useState(false);
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Please enter both your username and password.');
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
        <title>Sign in - VITA Tax Filing</title>
      </Helmet>
      <div className="narrow">
        <h1 className="page-title">Sign in</h1>
        <p className="muted">
          Sign in to prepare your taxes or continue where you left off.
        </p>
        <Card title="Your account">
          <form onSubmit={onSubmit} noValidate>
            {error ? (
              <div style={{ marginBottom: '1rem' }}>
                <Alert tone="danger" title="We could not sign you in">
                  {error}
                </Alert>
              </div>
            ) : null}
            <Input
              label="Username"
              name="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
            <Input
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <div style={{ marginTop: '1.25rem' }}>
              <Button type="submit" block loading={submitting}>
                Sign in
              </Button>
            </div>
          </form>
        </Card>
        <DemoSignIn onDemoStatus={setDemoEnabled} />
        <p className="muted" style={{ marginTop: '1rem' }}>
          Need help signing in? Ask a VITA volunteer at your site.
        </p>
        {!demoEnabled ? (<p className="muted">
          Setting up a new organization?{' '}
          <Link to="/initial-admin">Create the first administrator</Link>.
        </p>) : null}
      </div>
    </>
  );
}
