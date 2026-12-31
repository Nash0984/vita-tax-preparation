import { useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Button, Card, Input } from '../components/ui-lite';
import { apiRequest, errorMessage } from '../lib/api';
import { usePasswordPolicy } from '../lib/usePasswordPolicy';
import { Link } from '../lib/router';

/** A volunteer or taxpayer turns an invitation into an account. */
export default function JoinWithInvitation() {
  const { policy } = usePasswordPolicy();
  const [invitation, setInvitation] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState<{ username: string; passkeyRequired: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: { username: string }; passkeyRequired: boolean }>(
        '/api/auth/account-invitations/activate',
        { method: 'POST', body: { invitation: invitation.trim(), password } },
      );
      setInvitation('');
      setPassword('');
      setDone({ username: res.user.username, passkeyRequired: res.passkeyRequired });
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>Set up your account - VITA Tax Filing</title>
      </Helmet>
      <div className="narrow">
        <h1 className="page-title">Set up your account</h1>
        {done ? (
          <Alert tone="success" title="Your account is ready">
            <p>
              Sign in as <strong>{done.username}</strong>.
              {done.passkeyRequired ? ' At your first sign-in you will add a passkey.' : ''}
            </p>
            <p>
              <Link to="/login">Go to sign in</Link>
            </p>
          </Alert>
        ) : (
          <>
            <p className="muted">Use the invitation from your site. It expires after 24 hours and works once.</p>
            {error ? (
              <Alert tone="danger" title="Your account was not set up">
                {error}
              </Alert>
            ) : null}
            <Card title="Your invitation">
              <form onSubmit={submit} noValidate>
                <Input
                  label="Invitation"
                  name="invitation"
                  type="password"
                  value={invitation}
                  onChange={(event) => setInvitation(event.target.value)}
                  autoComplete="one-time-code"
                  required
                />
                <Input
                  label="Choose a password"
                  name="password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={policy?.minimumLength}
                  maxLength={policy?.maximumLength}
                  required
                  hint={policy ? `At least ${policy.minimumLength} characters.` : undefined}
                />
                <div style={{ marginTop: '1.25rem' }}>
                  <Button type="submit" block loading={submitting}>
                    Set up account
                  </Button>
                </div>
              </form>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
