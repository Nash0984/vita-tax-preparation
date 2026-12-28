import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Button, Card, Checkbox, Input, Select, Spinner, useToast } from '../components/ui-lite';
import { US_STATES } from '@shared/usStates';
import { api, errorMessage } from '../lib/api';
import { Link } from '../lib/router';
import { formatCurrency } from '../lib/format';
import {
  emptyDependent,
  formFromSources,
  isJoint,
  toForm1040Data,
  validateForm,
  type FormErrors,
  type PersonForm,
  type ReturnForm,
} from '../lib/returnForm';
import { readinessLabel } from '../lib/readinessLabels';
import type { QueueRow } from './PrepareQueue';
import ClientQuestionsCard from '../components/ClientQuestionsCard';
import TaxYearNotice from '../components/TaxYearNotice';
import Form1040Lines2025 from '../components/Form1040Lines2025';
import Form1040Lines2026 from '../components/Form1040Lines2026';
import { storedForm1040For2025 } from '@shared/form1040For2025';
import { storedForm1040For2026 } from '@shared/form1040For2026';

const FILING_STATUS_TEXT: Record<string, string> = {
  single: 'Single',
  married_joint: 'Married filing jointly',
  married_separate: 'Married filing separately',
  head_of_household: 'Head of household',
};

interface ReturnDetail {
  id: string;
  status: string;
  efileStatus: string;
  adjustedGrossIncome: number | null;
  taxableIncome: number | null;
  totalTax: number | null;
  refundAmount: number | null;
  form1040Data: Record<string, unknown> | null;
}

interface Readiness {
  ready: boolean;
  missing: string[];
}

const CENTS = 100;
const ATTESTATION_TEXT = 'I prepared this return from the information the taxpayer gave me, and I attest that it is accurate to the best of my knowledge.';

function PersonFields({
  prefix,
  title,
  value,
  errors,
  onChange,
}: {
  prefix: string;
  title: string;
  value: PersonForm;
  errors: FormErrors;
  onChange: (next: PersonForm) => void;
}) {
  const field = (key: keyof PersonForm, label: string, extra: Record<string, unknown> = {}) => (
    <Input
      label={`${title} ${label}`}
      value={value[key]}
      error={errors[`${prefix}.${key}`]}
      onChange={(e) => onChange({ ...value, [key]: e.target.value })}
      {...extra}
    />
  );
  return (
    <div className="row">
      {field('firstName', 'first name', { autoComplete: 'off' })}
      {field('lastName', 'last name', { autoComplete: 'off' })}
      {field('ssn', 'SSN', { hint: 'Practice data only. Format 123-45-6789.', autoComplete: 'off', inputMode: 'numeric' })}
      {field('age', 'age', { type: 'number', min: '0', max: '120', step: '1' })}
    </div>
  );
}

export default function PrepareReturn({ intakeId }: { intakeId: string }) {
  const toast = useToast();
  const [intake, setIntake] = useState<QueueRow | null>(null);
  const [detail, setDetail] = useState<ReturnDetail | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [form, setForm] = useState<ReturnForm | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [spouseUsername, setSpouseUsername] = useState('');

  const loadReturn = useCallback(async (returnId: string) => {
    const [response, ready] = await Promise.all([
      api.get<{ return: ReturnDetail }>(`/api/returns/${returnId}`),
      api.get<Readiness>(`/api/${returnId}/readiness`),
    ]);
    setDetail(response.return);
    setReadiness(ready);
    return response.return;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { sessions } = await api.get<{ sessions: QueueRow[] }>('/api/intake/queue');
        const row = sessions.find((s) => s.id === intakeId);
        if (!row) throw new Error('This intake is not in your list.');
        const saved = row.returnId ? await loadReturn(row.returnId) : null;
        if (!active) return;
        setIntake(row);
        setForm(formFromSources(row, saved?.form1040Data ?? null));
      } catch (error) {
        if (active) setLoadError(errorMessage(error));
      }
    })();
    return () => {
      active = false;
    };
  }, [intakeId, loadReturn]);

  if (loadError) {
    return (
      <Alert tone="danger" title="We could not open this intake">
        {loadError}
      </Alert>
    );
  }
  if (!intake || !form) return <Spinner label="Loading the intake" />;

  const filingStatus = intake.filingStatus;
  const joint = isJoint(filingStatus);
  const locked = detail ? ['queued', 'transmitted', 'accepted'].includes(detail.efileStatus) : false;
  const name = [intake.primaryFirstName, intake.primaryLastName].filter(Boolean).join(' ') || 'this household';

  const update = (change: (draft: ReturnForm) => ReturnForm) => setForm((current) => (current ? change(current) : current));

  async function run(work: () => Promise<void>) {
    setActionError(null);
    setBusy(true);
    try {
      await work();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  /** Saves the form. Returns the return id, or null when the form has errors. */
  async function save(): Promise<string | null> {
    const found = validateForm(form!, filingStatus);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setActionError('Fix the highlighted fields first.');
      return null;
    }
    const form1040Data = toForm1040Data(form!, filingStatus);
    if (detail) {
      await api.patch(`/api/returns/${detail.id}`, { form1040Data });
      await loadReturn(detail.id);
      return detail.id;
    }
    const created = await api.post<{ return: { id: string } }>('/api/returns', {
      intakeSessionId: intakeId,
      taxYear: intake!.taxYear,
      filingStatus,
      form1040Data,
    });
    await loadReturn(created.return.id);
    return created.return.id;
  }

  const onSave = () =>
    run(async () => {
      if (await save()) toast.success('The return was saved.');
    });

  const onCalculate = () =>
    run(async () => {
      const id = await save();
      if (!id) return;
      await api.post(`/api/returns/${id}/calculate`, {});
      await loadReturn(id);
      toast.success('The return was calculated.');
    });

  const onAttest = () =>
    run(async () => {
      if (!detail) return;
      await api.post('/api/attestation', { returnId: detail.id, attestationText: ATTESTATION_TEXT });
      await loadReturn(detail.id);
      toast.success('You attested. The Form 1040 was built.');
    });

  const onLinkSpouse = () =>
    run(async () => {
      if (!detail) return;
      await api.post(`/api/returns/${detail.id}/spouse`, { spouseUsername: spouseUsername.trim() });
      await loadReturn(detail.id);
      setSpouseUsername('');
      toast.success('The spouse account was linked. Earlier approvals were cleared.');
    });

  const money = (cents: number | null) => (cents === null ? '—' : formatCurrency(cents / CENTS));
  const calculated = detail?.totalTax !== null && detail?.totalTax !== undefined;
  const figures2025 = storedForm1040For2025(detail?.form1040Data);
  const figures2026 = storedForm1040For2026(detail?.form1040Data);

  return (
    <>
      <Helmet>
        <title>Prepare the return for {name} - VITA Tax Filing</title>
      </Helmet>
      <p>
        <Link to="/prepare">Back to the intakes</Link>
      </p>
      <h1 className="page-title">Prepare the return for {name}</h1>
      <p className="muted">
        Tax year {intake.taxYear}. Filing status: {filingStatus ? FILING_STATUS_TEXT[filingStatus] ?? filingStatus : 'not set'}.{' '}
        {intake.practice ? <><Badge tone="info">Practice household</Badge>. </> : null}Everything here is entered in dollars. Nothing is sent to the IRS from this page.
      </p>
      {intake.scenario ? <p className="muted">{intake.scenario}</p> : null}
      <TaxYearNotice taxYear={intake.taxYear} />

      {actionError ? (
        <Alert tone="danger" title="That did not work">
          {actionError}
        </Alert>
      ) : null}
      {locked ? (
        <Alert tone="warning" title="This return is locked">
          It is queued for or sent to the IRS. Use the correction step to change it.
        </Alert>
      ) : null}

      <form onSubmit={(e) => e.preventDefault()} noValidate aria-label="Return details">
        <Card title="Taxpayer">
          <PersonFields prefix="taxpayer" title="Taxpayer" value={form.taxpayer} errors={errors} onChange={(next) => update((f) => ({ ...f, taxpayer: { ...f.taxpayer, ...next } }))} />
          <Checkbox
            label="Taxpayer is legally blind"
            checked={form.taxpayer.isBlind}
            onChange={(e) => update((f) => ({ ...f, taxpayer: { ...f.taxpayer, isBlind: e.target.checked } }))}
          />
        </Card>

        {joint ? (
          <Card title="Spouse">
            <PersonFields prefix="spouse" title="Spouse" value={form.spouse} errors={errors} onChange={(next) => update((f) => ({ ...f, spouse: { ...f.spouse, ...next } }))} />
            <Checkbox
              label="Spouse is legally blind"
              checked={form.spouse.isBlind}
              onChange={(e) => update((f) => ({ ...f, spouse: { ...f.spouse, isBlind: e.target.checked } }))}
            />
          </Card>
        ) : null}

        <Card title="Address">
          <div className="row">
            <Input label="Street address" value={form.address.street} error={errors['address.street']} autoComplete="off" onChange={(e) => update((f) => ({ ...f, address: { ...f.address, street: e.target.value } }))} />
            <Input label="City" value={form.address.city} error={errors['address.city']} autoComplete="off" onChange={(e) => update((f) => ({ ...f, address: { ...f.address, city: e.target.value } }))} />
            <Select
              label="State"
              placeholder="Choose a state"
              options={US_STATES.map((st) => ({ value: st.code, label: `${st.code}, ${st.name}` }))}
              value={form.address.state.trim().toUpperCase()}
              error={errors['address.state']}
              onChange={(e) => update((f) => ({ ...f, address: { ...f.address, state: e.target.value } }))}
            />
            <Input label="ZIP code" value={form.address.zipCode} error={errors['address.zipCode']} inputMode="numeric" maxLength={5} autoComplete="off" onChange={(e) => update((f) => ({ ...f, address: { ...f.address, zipCode: e.target.value } }))} />
            {form.address.state.trim().toUpperCase() === 'MD' ? (
              <Input label="Maryland county" hint="For example baltimore_city. Maryland tax needs it." value={form.address.county} error={errors['address.county']} onChange={(e) => update((f) => ({ ...f, address: { ...f.address, county: e.target.value } }))} />
            ) : null}
          </div>
        </Card>

        <Card title="Income and withholding (dollars)">
          <div className="row">
            <Input label="Wages from W-2" value={form.wages} error={errors.wages} inputMode="decimal" onChange={(e) => update((f) => ({ ...f, wages: e.target.value }))} />
            <Input label="Federal income tax withheld" value={form.federalWithholding} error={errors.federalWithholding} inputMode="decimal" onChange={(e) => update((f) => ({ ...f, federalWithholding: e.target.value }))} />
            <Input label="Interest" value={form.interest} error={errors.interest} inputMode="decimal" onChange={(e) => update((f) => ({ ...f, interest: e.target.value }))} />
            <Input label="Other taxable income" hint="Pension, for example." value={form.otherIncome} error={errors.otherIncome} inputMode="decimal" onChange={(e) => update((f) => ({ ...f, otherIncome: e.target.value }))} />
          </div>
        </Card>

        <Card title={`Dependents (${form.dependents.length})`}>
          {form.dependents.length === 0 ? <p>No dependents.</p> : null}
          {form.dependents.map((dependent, index) => (
            <fieldset key={index} style={{ marginBottom: '1rem' }}>
              <legend>Dependent {index + 1}</legend>
              <PersonFields
                prefix={`dependents.${index}`}
                title="Dependent"
                value={dependent}
                errors={errors}
                onChange={(next) => update((f) => ({ ...f, dependents: f.dependents.map((d, i) => (i === index ? { ...d, ...next } : d)) }))}
              />
              <Checkbox
                label="Full-time student (at least 5 months of the tax year)"
                checked={dependent.fullTimeStudent}
                onChange={(e) => update((f) => ({ ...f, dependents: f.dependents.map((d, i) => (i === index ? { ...d, fullTimeStudent: e.target.checked } : d)) }))}
              />
              <Checkbox
                label="Permanently and totally disabled"
                checked={dependent.permanentlyDisabled}
                onChange={(e) => update((f) => ({ ...f, dependents: f.dependents.map((d, i) => (i === index ? { ...d, permanentlyDisabled: e.target.checked } : d)) }))}
              />
              <Button variant="secondary" onClick={() => update((f) => ({ ...f, dependents: f.dependents.filter((_, i) => i !== index) }))}>
                Remove dependent {index + 1}
              </Button>
            </fieldset>
          ))}
          <Button variant="secondary" onClick={() => update((f) => ({ ...f, dependents: [...f.dependents, emptyDependent()] }))}>
            Add a dependent
          </Button>
        </Card>

        <div className="row" style={{ margin: '1rem 0' }}>
          <Button variant="secondary" onClick={onSave} loading={busy} disabled={locked}>
            Save the return
          </Button>
          <Button onClick={onCalculate} loading={busy} disabled={locked}>
            Save and calculate
          </Button>
        </div>
      </form>

      {detail ? (
        <>
          <Card title="Figures">
            {calculated && figures2026 ? (
              <Form1040Lines2026 figures={figures2026} />
            ) : calculated && figures2025 ? (
              <Form1040Lines2025 figures={figures2025} />
            ) : calculated ? (
              <ul>
                <li>Adjusted gross income: {money(detail.adjustedGrossIncome)}</li>
                <li>Taxable income: {money(detail.taxableIncome)}</li>
                <li>Total federal tax: {money(detail.totalTax)}</li>
                <li>Refund: {money(detail.refundAmount)}</li>
              </ul>
            ) : (
              <p>Not calculated yet.</p>
            )}
          </Card>

          {figures2026 ? <ClientQuestionsCard returnId={detail.id} refreshKey={detail} /> : null}

          <Card title="Form 8879">
            <p>
              <Link to={`/form8879/${detail.id}`}>Form 8879: signatures and the ERO PIN</Link>
            </p>
          </Card>
          {form.address.state.trim().toUpperCase() === 'PA' ? (
            <Card title="Pennsylvania">
              <p>
                <Link to={`/pa-return/${detail.id}`}>Open the Pennsylvania PA-40 record for this return</Link>
              </p>
            </Card>
          ) : null}

          {intake.taxYear === 2026 && form.address.state.trim().toUpperCase() === 'MD' ? (
            <Card title="Maryland">
              <p>
                This is the federal figure only. Maryland has not published its 2026 resident booklet or tax table, and its own 2026 pages give two
                different standard deductions, so the app does not figure 2026 Maryland tax yet.
              </p>
            </Card>
          ) : null}

          {joint ? (
            <Card title="Spouse account">
              <p>The spouse signs with their own taxpayer account. Link it by username. Linking clears earlier approvals.</p>
              <Input label="Spouse account username" value={spouseUsername} autoComplete="off" onChange={(e) => setSpouseUsername(e.target.value)} />
              <div style={{ marginTop: '0.75rem' }}>
                <Button variant="secondary" onClick={onLinkSpouse} loading={busy} disabled={locked || spouseUsername.trim() === ''}>
                  Link the spouse account
                </Button>
              </div>
            </Card>
          ) : null}

          <Card title="Attest and build the Form 1040">
            <p>{ATTESTATION_TEXT}</p>
            <Button onClick={onAttest} loading={busy} disabled={locked || !calculated}>
              Attest and build the Form 1040
            </Button>
            {!calculated ? <p className="muted">Calculate the return first.</p> : null}
          </Card>

          <Card title="What is left before the return can be sent">
            {readiness?.ready ? (
              <Alert tone="success" title="Every step is done">
                The return can go to the e-file queue.
              </Alert>
            ) : (
              <ul>
                {(readiness?.missing ?? []).map((code) => (
                  <li key={code}>{readinessLabel(code)}</li>
                ))}
              </ul>
            )}
          </Card>
        </>
      ) : null}
    </>
  );
}
