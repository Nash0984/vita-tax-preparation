import { useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Button, Card, Input, Alert } from '../components/ui-lite';
import { useAuth } from '../lib/auth';
import { useRouter } from '../lib/router';
import { errorMessage } from '../lib/api';
import { Link } from '../lib/router';

export default function Login() {
  const { login } = useAuth();
  const { navigate } = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
        <p className="muted" style={{ marginTop: '1rem' }}>
          Need help signing in? Ask a VITA volunteer at your site.
        </p>
        <p className="muted">
          Setting up a new organization?{' '}
          <Link to="/initial-admin">Create the first administrator</Link>.
        </p>
      </div>
    </>
  );
}
