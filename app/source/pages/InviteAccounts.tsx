import { useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Button, Card, Input, Select } from '../components/ui-lite';
import { apiRequest, errorMessage } from '../lib/api';

const ROLES = [
  { value: 'taxpayer', label: 'Taxpayer' },
  { value: 'vita_preparer', label: 'Preparer' },
  { value: 'vita_quality_reviewer', label: 'Quality reviewer' },
  { value: 'vita_site_coordinator', label: 'Site coordinator' },
];

interface Issued {
  username: string;
  invitation: string;
  expiresAt: string;
}

/** An administrator issues one-time invitations and hands each to its person. */
export default function InviteAccounts() {
  const [username, setUsername] = useState('');
  const [role, setRole] = useState('taxpayer');
  const [issued, setIssued] = useState<Issued | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setIssued(null);
    setSubmitting(true);
    try {
      const name = username.trim();
      const res = await apiRequest<{ invitation: { invitation: string; expiresAt: string } }>(
        '/api/auth/authority/account-invitations',
        { method: 'POST', body: { username: name, role } },
      );
      setIssued({ username: name, ...res.invitation });
      setUsername('');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>Invite people - VITA Tax Filing</title>
      </Helmet>
      <div className="narrow">
        <h1 className="page-title">Invite people</h1>
        <p className="muted">
          Create a one-time invitation for a volunteer or a taxpayer. It expires after 24 hours. A new
          invitation for the same username replaces the old one.
        </p>
        {error ? (
          <Alert tone="danger" title="The invitation was not created">
            {error}
          </Alert>
        ) : null}
        {issued ? (
          <Alert tone="success" title={`Invitation for ${issued.username}`}>
            <p>Copy it now. It is not shown again. Give it to this person only.</p>
            <p style={{ overflowWrap: 'anywhere' }}>
              <code>{issued.invitation}</code>
            </p>
            <p>They enter it at the &quot;Set up your account&quot; page before {new Date(issued.expiresAt).toLocaleString('en-US')}.</p>
          </Alert>
        ) : null}
        <Card title="New invitation">
          <form onSubmit={submit} noValidate>
            <Input
              label="Username"
              name="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="off"
              required
              hint="3 to 64 letters, numbers, dots, dashes or underscores."
            />
            <Select label="Role" name="role" value={role} onChange={(event) => setRole(event.target.value)} options={ROLES} />
            <div style={{ marginTop: '1.25rem' }}>
              <Button type="submit" block loading={submitting}>
                Create invitation
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
