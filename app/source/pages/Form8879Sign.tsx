import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Button, Card, Checkbox, Input, Spinner, useToast } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { hasRole, useAuth, type UserRole } from '../lib/auth';
import { Link, useRouter } from '../lib/router';
import TaxYearNotice from '../components/TaxYearNotice';

type Viewer = 'taxpayer' | 'spouse' | 'staff';

interface Form8879Status {
  status: 'not_started' | 'pending_taxpayer' | 'pending_ero' | 'complete';
  taxpayerSigned: boolean;
  taxpayerTypedName?: string;
  spouseRequired: boolean;
  spouseSigned: boolean;
  spouseTypedName?: string;
  eroAttested: boolean;
  signatureRequestId?: string;
  spouseSignatureRequestId?: string;
}

interface Loaded {
  form8879: Form8879Status;
  viewer: Viewer;
  taxYear?: number;
}

const ERO_ROLES: UserRole[] = ['vita_site_coordinator', 'admin'];
const PIN_PATTERN = /^[1-9]\d{4}$/;

const STATUS_TEXT: Record<Form8879Status['status'], string> = {
  not_started: 'Not started',
  pending_taxpayer: 'Waiting for signatures',
  pending_ero: 'Waiting for the electronic return originator (ERO)',
  complete: 'Complete',
};

function SignatureLine({ label, signed, name }: { label: string; signed: boolean; name?: string }) {
  return (
    <li>
      {label}: <Badge tone={signed ? 'success' : 'warning'}>{signed ? 'Signed' : 'Not signed yet'}</Badge>
      {signed && name ? <> by {name}</> : null}
    </li>
  );
}

export default function Form8879Sign({ returnId }: { returnId: string }) {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const toast = useToast();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [consentText, setConsentText] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<{ agreed?: string; typedName?: string; pin?: string }>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const base = `/api/form8879/${encodeURIComponent(returnId)}`;

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setLoaded(await api.get<Loaded>(base));
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner label="Loading Form 8879" />;
  if (loadError || !loaded) {
    return (
      <Alert tone="danger" title="We could not load Form 8879">
        {loadError ?? 'Try again in a moment.'}
      </Alert>
    );
  }

  const { form8879: status, viewer } = loaded;
  const isSpouse = viewer === 'spouse';
  const youSigned = isSpouse ? status.spouseSigned : status.taxpayerSigned;
  const requestOpened = isSpouse ? Boolean(status.spouseSignatureRequestId) : Boolean(status.signatureRequestId);
  const canAttest = hasRole(user, ERO_ROLES) && status.status === 'pending_ero';

  async function run(action: () => Promise<void>) {
    setActionError(null);
    setBusy(true);
    try {
      await action();
      await load();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const open = () =>
    run(async () => {
      const path = isSpouse ? 'spouse-signature-request' : 'signature-request';
      const created = await api.post<{ consentText: string }>(`${base}/${path}`, {});
      setConsentText(created.consentText);
    });

  const sign = () => {
    const next: typeof errors = {};
    if (!agreed) next.agreed = 'Check the box to agree before signing.';
    if (!typedName.trim()) next.typedName = 'Type your full name to sign.';
    setErrors(next);
    if (Object.keys(next).length > 0) return Promise.resolve();
    return run(async () => {
      await api.post(`${base}/${isSpouse ? 'spouse-sign' : 'sign'}`, { typedName: typedName.trim(), consentAccepted: true });
      setConsentText(null);
      toast.success('Your signature was recorded.');
    });
  };

  const attest = () => {
    if (!PIN_PATTERN.test(pin)) {
      setErrors({ pin: 'Enter a 5-digit PIN of your choice. It cannot start with 0.' });
      return Promise.resolve();
    }
    setErrors({});
    return run(async () => {
      await api.post(`${base}/ero-attest`, { eroPin: Number(pin) });
      setPin('');
      toast.success('The ERO attestation was recorded.');
    });
  };

  return (
    <>
      <Helmet>
        <title>Form 8879 signature - VITA Tax Filing</title>
      </Helmet>
      <p>
        <Link to={loaded.viewer === 'staff' ? '/quality-review' : '/dashboard'}>
          {loaded.viewer === 'staff' ? 'Back to the review queue' : 'Back to your dashboard'}
        </Link>
      </p>
      <h1 className="page-title">Form 8879: e-file signature</h1>
      <p className="muted">
        Form 8879 is the declaration that lets the site e-file your return. {status.spouseRequired ? 'On a joint return both spouses sign. ' : ''}
        Then the ERO enters a PIN. Nothing is sent to the IRS from this page.
      </p>

      <TaxYearNotice taxYear={loaded.taxYear} />
      <Card title="Where this stands">
        <p>
          <strong>Status:</strong> {STATUS_TEXT[status.status]}
        </p>
        <ul>
          <SignatureLine label="Taxpayer" signed={status.taxpayerSigned} name={status.taxpayerTypedName} />
          {status.spouseRequired ? <SignatureLine label="Spouse" signed={status.spouseSigned} name={status.spouseTypedName} /> : null}
          <li>
            ERO attestation: <Badge tone={status.eroAttested ? 'success' : 'warning'}>{status.eroAttested ? 'Recorded' : 'Not yet'}</Badge>
          </li>
        </ul>
      </Card>

      {actionError ? (
        <Alert tone="danger" title="That did not work">
          {actionError}
        </Alert>
      ) : null}

      {viewer !== 'staff' && !youSigned && status.status !== 'complete' ? (
        <Card title={isSpouse ? 'Sign as the spouse' : 'Sign your return'}>
          {!consentText ? (
            <>
              <p>{requestOpened ? 'Read the declaration, then sign.' : 'Open the declaration to read it and sign.'}</p>
              <Button onClick={open} loading={busy}>
                Read the declaration
              </Button>
            </>
          ) : (
            <>
              <blockquote>{consentText}</blockquote>
              <Checkbox label="I have read the declaration and I agree." checked={agreed} error={errors.agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <Input
                label="Type your full legal name to sign"
                hint="Typing your name here counts as your electronic signature."
                value={typedName}
                error={errors.typedName}
                autoComplete="name"
                onChange={(e) => setTypedName(e.target.value)}
              />
              <div className="row" style={{ marginTop: '1.25rem' }}>
                <Button variant="secondary" onClick={() => navigate('/dashboard')}>
                  Cancel
                </Button>
                <Button onClick={sign} loading={busy}>
                  Sign Form 8879
                </Button>
              </div>
            </>
          )}
        </Card>
      ) : null}

      {viewer !== 'staff' && youSigned ? (
        <Alert tone="success" title="You have signed">
          {status.status === 'complete' ? 'Form 8879 is complete.' : 'The rest of the steps are done by the site staff.'}
        </Alert>
      ) : null}

      {canAttest ? (
        <Card title="ERO attestation">
          <p>{status.spouseRequired ? 'Both signatures are in.' : 'Your signature is in.'} Choose a 5-digit PIN. It is stored encrypted and is not shown again.</p>
          <Input
            label="ERO PIN (5 digits)"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            value={pin}
            error={errors.pin}
            onChange={(e) => setPin(e.target.value)}
          />
          <div style={{ marginTop: '1.25rem' }}>
            <Button onClick={attest} loading={busy}>
              Attest as ERO
            </Button>
          </div>
        </Card>
      ) : null}
    </>
  );
}
