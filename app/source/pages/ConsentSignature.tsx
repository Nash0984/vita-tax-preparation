import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  Spinner,
  useToast,
} from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { useRouter } from '../lib/router';
import TaxYearNotice from '../components/TaxYearNotice';

// Consent text is bundled locally (no third-party fetch). The form version is
// tracked so signatures can be tied to the exact text the taxpayer agreed to.
const CONSENT_FORM_VERSION = '2024.1';
const CONSENT_TEXT = [
  'I authorize the VITA site and its trained volunteers to prepare my federal tax return using the information I provided.',
  'I understand that I am responsible for the accuracy of my return. Volunteers will review my return with me before it is sent to the IRS.',
  'I authorize my return to be filed electronically (e-filed) with the IRS.',
  'I understand that my tax information is protected and is only shared as allowed by law.',
];

interface ReturnSummary {
  id: string | number;
  taxpayerName?: string;
  taxYear?: number;
  /** The caller's part: the filer, or the linked spouse on a joint return. */
  signerRole?: 'taxpayer' | 'spouse' | null;
}

export default function ConsentSignature({ returnId }: { returnId: string }) {
  const { navigate } = useRouter();
  const toast = useToast();

  const [summary, setSummary] = useState<ReturnSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [agreed, setAgreed] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [errors, setErrors] = useState<{ agreed?: string; typedName?: string }>(
    {},
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        // Best-effort: fetch the list of returns and find this one so we can
        // show a friendly summary. If it is unavailable we still allow signing.
        const data = await api.get('/api/returns');
        const list = Array.isArray(data)
          ? (data as ReturnSummary[])
          : (data as { returns?: ReturnSummary[]; data?: ReturnSummary[] })
              ?.returns ||
            (data as { data?: ReturnSummary[] })?.data ||
            [];
        const found = list.find((r) => String(r.id) === String(returnId));
        if (active) setSummary(found || { id: returnId });
      } catch (err) {
        if (active) {
          setSummary({ id: returnId });
          setLoadError(errorMessage(err));
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [returnId]);

  async function submit() {
    const nextErrors: typeof errors = {};
    if (!agreed)
      nextErrors.agreed = 'Please check the box to agree before signing.';
    if (!typedName.trim())
      nextErrors.typedName = 'Please type your full name to sign.';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitError(null);
    setSubmitting(true);
    try {
      // Record consent first, then the signature. The server computes the
      // document hash from the return's stored XML/canonical JSON; the client
      // never sends any document content.
      // The e-file consent belongs to the filer. The spouse on a joint return only signs.
      if (!isSpouse) {
        await api.post('/api/consent', {
          returnId,
          consentType: 'irs_efile',
          formVersion: CONSENT_FORM_VERSION,
          agreed: true,
        });
      }
      await api.post('/api/signature', {
        returnId,
        signerRole: isSpouse ? 'spouse' : 'taxpayer',
        signatureMethod: 'typed_name',
        typedName: typedName.trim(),
      });
      toast.success('Thank you. Your consent and signature were recorded.');
      navigate('/dashboard');
    } catch (err) {
      setSubmitError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const isSpouse = summary?.signerRole === 'spouse';

  if (loading) return <Spinner label="Loading your return" />;

  return (
    <>
      <Helmet>
        <title>
          Consent to prepare and e-file your return - VITA Tax Filing
        </title>
      </Helmet>
      <h1 className="page-title">
        {isSpouse ? 'Sign the joint return as the spouse' : 'Consent to prepare and e-file your return'}
      </h1>
      {isSpouse ? (
        <p className="muted">
          This is a joint return. Both spouses sign before it can be e-filed. The consent below was given by the other spouse; you sign for yourself.
        </p>
      ) : null}
      <p className="muted">
        This consent lets our volunteers prepare your return and e-file it with
        the IRS. Read it below. Then check the box and type your name to sign.
        This page is not IRS Form 8879. It does not show your tax, refund or
        amount owed, and it does not use a PIN.
      </p>

      {summary ? (
        <p>
          <strong>Return:</strong>{' '}
          {summary.taxYear ? `${summary.taxYear} ` : ''}tax return
          {summary.taxpayerName ? ` for ${summary.taxpayerName}` : ''}
        </p>
      ) : null}

      <TaxYearNotice taxYear={summary?.taxYear} />
      {loadError ? (
        <Alert tone="warning" title="We could not load full details">
          You can still read and sign the consent below.
        </Alert>
      ) : null}

      <Card title="Consent to prepare and e-file your return">
        <p className="muted">Form version {CONSENT_FORM_VERSION}</p>
        <ul>
          {CONSENT_TEXT.map((line, i) => (
            <li key={i} style={{ marginBottom: '0.5rem' }}>
              {line}
            </li>
          ))}
        </ul>
      </Card>

      <Card title={isSpouse ? 'Sign as the spouse' : 'Sign your return'}>
        {submitError ? (
          <div style={{ marginBottom: '1rem' }}>
            <Alert tone="danger" title="We could not record your signature">
              {submitError}
            </Alert>
          </div>
        ) : null}
        <Checkbox
          label="I have read and I agree to the consent above."
          checked={agreed}
          error={errors.agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        <Input
          label="Type your full legal name to sign"
          hint="Typing your name here counts as your electronic signature."
          value={typedName}
          error={errors.typedName}
          autoComplete="name"
          onChange={(e) => setTypedName(e.target.value)}
        />
        <div style={{ marginTop: '1.25rem' }} className="row">
          <Button variant="secondary" onClick={() => navigate('/dashboard')}>
            Cancel
          </Button>
          <Button onClick={submit} loading={submitting}>
            Sign and continue
          </Button>
        </div>
      </Card>
    </>
  );
}
