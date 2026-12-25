import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Alert, Button, Card, Input, Spinner} from './ui-lite';
import {api, errorMessage} from '../lib/api';
import type {PasswordPolicy} from '../lib/usePasswordPolicy';

interface ManagedPasswordPolicy extends PasswordPolicy {
  /** True only for the platform owner. */
  canEdit: boolean;
}

/**
 * Lets the platform owner change the minimum password length. Any other admin
 * sees nothing, because the server refuses their change anyway.
 */
export function PasswordMinimumLengthCard() {
  const [policy, setPolicy] = useState<ManagedPasswordPolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const loaded = await api.get<ManagedPasswordPolicy>(
        '/api/auth/password-policy/manage',
      );
      setPolicy(loaded);
      setDraft(String(loaded.minimumLength));
    } catch {
      // No policy card when the owner check cannot be read.
      setPolicy(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner label="Loading password setting..." />;
  if (!policy?.canEdit) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!policy) return;
    setError(null);
    setSaved(false);
    const minimumLength = Number(draft);
    if (
      !Number.isInteger(minimumLength) ||
      minimumLength < policy.hardFloor ||
      minimumLength > policy.ceiling
    ) {
      setError(
        `Enter a whole number from ${policy.hardFloor} to ${policy.ceiling}.`,
      );
      return;
    }
    setSaving(true);
    try {
      const updated = await api.put<PasswordPolicy>(
        '/api/auth/password-policy',
        {
          minimumLength,
        },
      );
      setPolicy({...policy, ...updated});
      setDraft(String(updated.minimumLength));
      setSaved(true);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="Security settings">
      <form onSubmit={submit} noValidate>
        <Input
          label="Minimum password length"
          name="minimumPasswordLength"
          type="number"
          inputMode="numeric"
          min={policy.hardFloor}
          max={policy.ceiling}
          step={1}
          value={draft}
          onChange={event => {
            setDraft(event.target.value);
            setSaved(false);
          }}
          hint={`Fewest characters a new or changed password may have, from ${policy.hardFloor} to ${policy.ceiling}. Existing passwords are not affected.`}
          required
        />
        {error ? (
          <Alert tone="danger" title="Setting not saved">
            {error}
          </Alert>
        ) : null}
        {saved ? (
          <Alert tone="success" title="Setting saved">
            New and changed passwords now need at least {policy.minimumLength}{' '}
            characters.
          </Alert>
        ) : null}
        <div style={{marginTop: '1rem'}}>
          <Button type="submit" loading={saving}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}
