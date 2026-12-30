import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { QUALITY_REVIEW_CHECKLIST, CHECKLIST_SOURCE } from '@shared/qualityReviewChecklist';
import { Alert, Badge, Button, Card, Checkbox, Input, Select, Spinner, useToast } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { formatCurrency } from '../lib/format';
import { compareIntake, type IntakeFacts } from '../lib/intakeCompare';
import { Link } from '../lib/router';
import { readinessLabel } from '../lib/readinessLabels';
import TaxYearNotice from '../components/TaxYearNotice';
import Form1040Lines2025 from '../components/Form1040Lines2025';
import Form1040Lines2026 from '../components/Form1040Lines2026';
import { storedForm1040For2025 } from '@shared/form1040For2025';
import { storedForm1040For2026 } from '@shared/form1040For2026';
import {
  emptyChecklistState,
  maskSsn,
  reviewIsCurrent,
  toAnswers,
  validateChecklistState,
  type ChecklistState,
  type ChoiceValue,
} from '../lib/reviewChecklist';

interface ReturnDetail {
  id: string;
  intakeSessionId?: string | null;
  filingStatus: string | null;
  taxYear: number;
  efileStatus: string;
  adjustedGrossIncome: number | null;
  taxableIncome: number | null;
  totalTax: number | null;
  refundAmount: number | null;
  form1040Data: Record<string, any> | null;
}

interface Readiness {
  ready: boolean;
  missing: string[];
}

const CENTS = 100;

const CONTACT_OPTIONS = [
  { value: 'in_person', label: 'In person' },
  { value: 'phone', label: 'By phone' },
  { value: 'video', label: 'By video' },
];

const ANSWER_OPTIONS = [
  { value: 'pass', label: 'Pass' },
  { value: 'fail', label: 'Fail' },
  { value: 'not_applicable', label: 'Not applicable' },
];

function Person({ title, person, reveal }: { title: string; person?: Record<string, any>; reveal: boolean }) {
  if (!person) return null;
  const ssn = String(person.ssn ?? '');
  return (
    <li>
      {title}: {person.firstName} {person.lastName}, age {person.age}, SSN {reveal ? ssn : maskSsn(ssn)}
    </li>
  );
}

export default function ReviewReturn({ returnId }: { returnId: string }) {
  const toast = useToast();
  const [detail, setDetail] = useState<ReturnDetail | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [state, setState] = useState<ChecklistState>(emptyChecklistState);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [idChecked, setIdChecked] = useState(false);
  const [contactMethod, setContactMethod] = useState('');
  const [adviceErrors, setAdviceErrors] = useState<{ id?: string; contact?: string }>({});
  const [reveal, setReveal] = useState(false);
  const [intake, setIntake] = useState<IntakeFacts | null>(null);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [response, ready] = await Promise.all([
      api.get<{ return: ReturnDetail }>(`/api/returns/${returnId}`),
      api.get<Readiness>(`/api/${returnId}/readiness`),
    ]);
    setDetail(response.return);
    setReadiness(ready);
    const intakeId = response.return.intakeSessionId;
    if (intakeId) {
      try {
        setIntake((await api.get<{ session: IntakeFacts }>(`/api/intake/${intakeId}`)).session);
        setIntakeError(null);
      } catch (error) {
        setIntake(null);
        setIntakeError(errorMessage(error));
      }
    }
  }, [returnId]);

  useEffect(() => {
    load().catch((error) => setLoadError(errorMessage(error)));
  }, [load]);

  if (loadError) {
    return (
      <Alert tone="danger" title="We could not open this return">
        {loadError}
      </Alert>
    );
  }
  if (!detail || !readiness) return <Spinner label="Loading the return" />;

  const data = detail.form1040Data ?? {};
  const figures2025 = storedForm1040For2025(detail.form1040Data);
  const figures2026 = storedForm1040For2026(detail.form1040Data);
  const joint = detail.filingStatus === 'married_joint';
  const money = (cents: number | null) => (cents === null ? '—' : formatCurrency(cents / CENTS));
  const built = !readiness.missing.includes('form1040_xml') && !readiness.missing.includes('preparer_attestation');
  const reviewed = reviewIsCurrent(readiness.missing);
  const needsAdvice = reviewed && readiness.missing.includes('taxpayer_advice');
  const adviceDone = reviewed && !readiness.missing.includes('taxpayer_advice');
  const locked = ['queued', 'transmitted', 'accepted'].includes(detail.efileStatus);

  async function run(work: () => Promise<void>) {
    setActionError(null);
    setBusy(true);
    try {
      await work();
    } catch (error) {
      setActionError(errorMessage(error));
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const setItem = (id: string, change: Partial<{ choice: ChoiceValue; reason: string }>) =>
    setState((current) => ({ ...current, [id]: { ...current[id], ...change } }));

  const submitReview = () => {
    const found = validateChecklistState(state);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setActionError('Answer every item before you submit. The highlighted ones need attention.');
      return Promise.resolve();
    }
    return run(async () => {
      await api.post('/api/quality-review', { returnId, checklist: toAnswers(state) });
      await load();
      toast.success('The review passed.');
    });
  };

  const submitAdvice = () => {
    const found: typeof adviceErrors = {};
    if (!idChecked) found.id = 'Confirm that you checked the photo ID again.';
    if (!contactMethod) found.contact = 'Say how you contacted the taxpayer.';
    setAdviceErrors(found);
    if (Object.keys(found).length > 0) return Promise.resolve();
    return run(async () => {
      await api.post('/api/quality-review/advice', { returnId, idRechecked: true, contactMethod });
      await load();
      toast.success('The advice was recorded. The taxpayer can sign now.');
    });
  };

  return (
    <>
      <Helmet>
        <title>Quality review - VITA Tax Filing</title>
      </Helmet>
      <p>
        <Link to="/prepare">Back to the intakes</Link>
      </p>
      <h1 className="page-title">Quality review</h1>
      <p className="muted">
        Tax year {detail.taxYear}. Pub 5838 section 5-3: answer every item, then re-check the photo ID and contact the taxpayer before they sign.
        Nothing is sent to the IRS from this page.
      </p>

      <TaxYearNotice taxYear={detail.taxYear} />
      {actionError ? (
        <Alert tone="danger" title="That did not work">
          {actionError}
        </Alert>
      ) : null}
      {locked ? (
        <Alert tone="warning" title="This return is locked">
          It is queued for or sent to the IRS.
        </Alert>
      ) : null}
      {!built ? (
        <Alert tone="warning" title="The preparer has not finished">
          The preparer must attest to the return, which builds the Form 1040, before it can be reviewed.
        </Alert>
      ) : null}

      <Card title="The return">
        <ul>
          <Person title="Taxpayer" person={data.taxpayerInfo} reveal={reveal} />
          {joint ? <Person title="Spouse" person={data.spouseInfo} reveal={reveal} /> : null}
          <li>
            Address: {data.address?.street}, {data.address?.city}, {data.address?.state} {data.address?.zipCode}
          </li>
          <li>Filing status: {detail.filingStatus ?? 'not set'}</li>
          <li>Adjusted gross income: {money(detail.adjustedGrossIncome)}</li>
          <li>Taxable income: {money(detail.taxableIncome)}</li>
          <li>Total federal tax: {money(detail.totalTax)}</li>
          <li>Refund: {figures2026 && detail.refundAmount === null ? 'Not settled. See the form lines below.' : money(detail.refundAmount)}</li>
          <li>
            Dependents:{' '}
            {Array.isArray(data.dependents) ? data.dependents.length : 0}
          </li>
        </ul>
        <Button variant="secondary" onClick={() => setReveal((shown) => !shown)}>
          {reveal ? 'Hide the SSNs' : 'Show the SSNs to check them'}
        </Button>
      </Card>

      {figures2025 ? (
        <Card title="2025 Form 1040, line by line">
          <Form1040Lines2025 figures={figures2025} />
        </Card>
      ) : null}
      {figures2026 ? (
        <Card title="2026 Form 1040, line by line">
          <Form1040Lines2026 figures={figures2026} />
        </Card>
      ) : null}

      {detail.intakeSessionId ? (
        <Card title="What the taxpayer reported at intake">
          {intake ? (
            <table className="ui-table">
              <caption className="visually-hidden">The intake compared with the return</caption>
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">At intake</th>
                  <th scope="col">On the return</th>
                  <th scope="col">Check</th>
                </tr>
              </thead>
              <tbody>
                {compareIntake(intake, detail).map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td>{row.atIntake}</td>
                    <td>{row.onReturn}</td>
                    <td>{row.same === null ? 'Not compared' : row.same ? <Badge tone="success">Same</Badge> : <Badge tone="warning">Differs</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Alert tone="warning" title="We could not read the intake">
              {intakeError ?? 'The intake is not available.'}
            </Alert>
          )}
          <p className="muted">Form 13614-C itself is on paper. Check items 3 to 5 against the paper form with the taxpayer.</p>
        </Card>
      ) : null}

      <Card title={`Quality review checklist (${QUALITY_REVIEW_CHECKLIST.length} items)`}>
        <p className="muted">{CHECKLIST_SOURCE}</p>
        <form onSubmit={(e) => e.preventDefault()} noValidate aria-label="Quality review checklist">
          {QUALITY_REVIEW_CHECKLIST.map((item, index) => {
            const entry = state[item.id];
            return (
              <fieldset key={item.id} style={{ marginBottom: '1.25rem' }}>
                <legend>
                  {index + 1}. {item.text}
                </legend>
                <Select
                  label={`Answer for item ${index + 1}`}
                  value={entry.choice}
                  placeholder="Choose an answer"
                  options={ANSWER_OPTIONS.filter((option) => item.canBeNotApplicable || option.value !== 'not_applicable')}
                  error={errors[item.id]}
                  onChange={(e) => setItem(item.id, { choice: e.target.value as ChoiceValue })}
                />
                {entry.choice === 'fail' || entry.choice === 'not_applicable' ? (
                  <Input
                    label={entry.choice === 'fail' ? `What was wrong (item ${index + 1})` : `Why it does not apply (item ${index + 1})`}
                    value={entry.reason}
                    onChange={(e) => setItem(item.id, { reason: e.target.value })}
                  />
                ) : null}
              </fieldset>
            );
          })}
          <Button onClick={submitReview} loading={busy} disabled={locked || !built}>
            Submit the review
          </Button>
        </form>
      </Card>

      {needsAdvice ? (
        <Card title="Advise the taxpayer">
          <p>
            The review passed. Before the taxpayer signs, re-check their photo ID (and the spouse&apos;s on a joint return), contact them, and go over
            their responsibility for the information on the return.
          </p>
          <Checkbox
            label="I checked the photo ID again."
            checked={idChecked}
            error={adviceErrors.id}
            onChange={(e) => setIdChecked(e.target.checked)}
          />
          <Select
            label="How did you contact the taxpayer?"
            value={contactMethod}
            placeholder="Choose one"
            options={CONTACT_OPTIONS}
            error={adviceErrors.contact}
            onChange={(e) => setContactMethod(e.target.value)}
          />
          <div style={{ marginTop: '1rem' }}>
            <Button onClick={submitAdvice} loading={busy} disabled={locked}>
              Record the advice
            </Button>
          </div>
        </Card>
      ) : null}
      {adviceDone ? (
        <Alert tone="success" title="The taxpayer was advised">
          They can sign now, after the preparer and the reviewer are done with their steps.
        </Alert>
      ) : null}

      <Card title="What is left before the return can be sent">
        {readiness.ready ? (
          <Alert tone="success" title="Every step is done">
            The return can go to the e-file queue.
          </Alert>
        ) : (
          <ul>
            {readiness.missing.map((code) => (
              <li key={code}>{readinessLabel(code)}</li>
            ))}
          </ul>
        )}
        <p>
          <Badge tone={reviewed ? 'success' : 'warning'}>{reviewed ? 'Review current' : 'Review not done'}</Badge>
        </p>
      </Card>
    </>
  );
}
