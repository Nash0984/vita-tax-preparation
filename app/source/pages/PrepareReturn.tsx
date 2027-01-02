import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Button, Card, Checkbox, Input, Select, Spinner, useToast } from '../components/ui-lite';
import { US_STATES } from '@shared/usStates';
import { api, errorMessage } from '../lib/api';
import { Link } from '../lib/router';
import { formatCurrency } from '../lib/format';
import {
  dollarsToCents,
  emptyDependent,
  emptySourceDocuments,
  emptyW2Entry,
  formFromSources,
  isJoint,
  rollUpSourceDocuments,
  toForm1040Data,
  validateForm,
  type FormErrors,
  type PersonForm,
  type ReturnForm,
  type SourceDocumentsForm,
} from '../lib/returnForm';
import { readinessLabel } from '../lib/readinessLabels';
import type { QueueRow } from './PrepareQueue';
import ClientQuestionsCard from '../components/ClientQuestionsCard';
import FederalFormChecksCard from '../components/FederalFormChecksCard';
import ImmigrationTaxChecksCard from '../components/ImmigrationTaxChecksCard';
import TaxYearNotice from '../components/TaxYearNotice';
import Form1040Lines2025 from '../components/Form1040Lines2025';
import Form1040Lines2026 from '../components/Form1040Lines2026';
import DirectDepositSection from '../components/DirectDepositSection';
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
      {field('ssn', 'SSN', { hint: 'Format 900-70-1234. Real numbers are not accepted yet.', autoComplete: 'off', inputMode: 'numeric' })}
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
  const [notifyTemplate, setNotifyTemplate] = useState('ready_to_sign');
  const [notifyChannel, setNotifyChannel] = useState('in_app');
  const [notifyLocale, setNotifyLocale] = useState('en');
  const [notifyStatus, setNotifyStatus] = useState<string | null>(null);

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
        Everything here is entered in dollars. Nothing is sent to the IRS from this page.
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

        <Card title="Source documents and income (dollars)">
          {(() => {
            const fallbackDocs = (): SourceDocumentsForm => ({
              ...emptySourceDocuments(),
              w2s: [{ ...emptyW2Entry(), wages: form.wages, federalWithholding: form.federalWithholding }],
              interest1099Int: form.interest,
              retirement1099R: form.otherIncome,
            });
            const docs = form.sourceDocuments ?? fallbackDocs();
            const updateDocs = (fn: (d: SourceDocumentsForm) => SourceDocumentsForm) =>
              update((f) => {
                const nextDocs = fn(f.sourceDocuments ?? fallbackDocs());
                return { ...f, sourceDocuments: nextDocs, ...rollUpSourceDocuments(nextDocs) };
              });
            return (
              <div style={{ display: 'grid', gap: '1rem' }}>
                <details open>
                  <summary><strong>Forms W-2 ({docs.w2s.length})</strong></summary>
                  {docs.w2s.map((w2, idx) => (
                    <div key={idx} style={{ marginTop: '0.75rem', paddingTop: '0.5rem', borderTop: idx > 0 ? '1px solid #d9e2ec' : undefined }}>
                      <p><strong>W-2 #{idx + 1}</strong></p>
                      <div className="row">
                        <Input label="Employer" value={w2.employerName} onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, employerName: e.target.value } : item)) }))} />
                        <Input label={idx === 0 ? 'Wages from W-2' : 'Box 1 Wages'} hint="Box 1" value={w2.wages} error={idx === 0 ? errors.wages : undefined} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, wages: e.target.value } : item)) }))} />
                        <Input label={idx === 0 ? 'Federal income tax withheld' : 'Box 2 Federal withheld'} hint="Box 2" value={w2.federalWithholding} error={idx === 0 ? errors.federalWithholding : undefined} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, federalWithholding: e.target.value } : item)) }))} />
                        <Input label="Box 15 State" maxLength={2} value={w2.stateCode} onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, stateCode: e.target.value.toUpperCase() } : item)) }))} />
                        <Input label="Box 16 State wages" value={w2.stateWages} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, stateWages: e.target.value } : item)) }))} />
                        <Input label="Box 17 State tax" value={w2.stateWithholding} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, stateWithholding: e.target.value } : item)) }))} />
                        <Input label="Box 18 Local wages" value={w2.localWages} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, localWages: e.target.value } : item)) }))} />
                        <Input label="Box 19 Local tax" value={w2.localWithholding} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((item, i) => (i === idx ? { ...item, localWithholding: e.target.value } : item)) }))} />
                      </div>
                      {docs.w2s.length > 1 ? (
                        <Button type="button" variant="secondary" onClick={() => updateDocs((d) => ({ ...d, w2s: d.w2s.filter((_, i) => i !== idx) }))}>
                          Remove W-2
                        </Button>
                      ) : null}
                    </div>
                  ))}
                  <div style={{ marginTop: '0.5rem' }}>
                    <Button type="button" variant="secondary" onClick={() => updateDocs((d) => ({ ...d, w2s: [...d.w2s, emptyW2Entry()] }))}>
                      Add another W-2
                    </Button>
                  </div>
                </details>

                <details>
                  <summary><strong>1099-INT and 1099-DIV</strong></summary>
                  <div className="row" style={{ marginTop: '0.5rem' }}>
                    <Input label="Interest" hint="Form 1099-INT" value={docs.interest1099Int} error={errors.interest} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, interest1099Int: e.target.value }))} />
                    <Input label="1099-DIV Ordinary dividends" value={docs.dividends1099Div} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, dividends1099Div: e.target.value }))} />
                  </div>
                </details>

                <details>
                  <summary><strong>1099-R and SSA-1099</strong></summary>
                  <div className="row" style={{ marginTop: '0.5rem' }}>
                    <Input label="1099-R Taxable retirement" value={docs.retirement1099R} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, retirement1099R: e.target.value }))} />
                    <Input label="SSA-1099 Social Security" value={docs.ssa1099} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, ssa1099: e.target.value }))} />
                  </div>
                </details>

                <details>
                  <summary><strong>1099-G and 1099-NEC</strong></summary>
                  <div className="row" style={{ marginTop: '0.5rem' }}>
                    <Input label="1099-G Unemployment" value={docs.unemployment1099G} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, unemployment1099G: e.target.value }))} />
                    <Input label="1099-NEC Nonemployee comp" value={docs.nec1099Nec} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, nec1099Nec: e.target.value }))} />
                  </div>
                </details>

                <details>
                  <summary><strong>1098-T and Form 2441</strong></summary>
                  <div className="row" style={{ marginTop: '0.5rem' }}>
                    <Input label="1098-T Qualified tuition" value={docs.tuition1098T} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, tuition1098T: e.target.value }))} />
                    <Input label="Form 2441 Child care expenses" value={docs.childCare2441} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, childCare2441: e.target.value }))} />
                  </div>
                </details>

                <details>
                  <summary><strong>Schedule 1 adjustments</strong></summary>
                  <div className="row" style={{ marginTop: '0.5rem' }}>
                    <Input label="Educator expenses" value={docs.educatorExpenses ?? ''} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, educatorExpenses: e.target.value }))} />
                    <Input label="Traditional IRA deduction" value={docs.iraDeduction} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, iraDeduction: e.target.value }))} />
                    <Input label="Student loan interest" value={docs.studentLoanInterest} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, studentLoanInterest: e.target.value }))} />
                  </div>
                </details>

                <details>
                  <summary><strong>Form 8889 (HSA)</strong></summary>
                  <div className="row" style={{ marginTop: '0.5rem' }}>
                    <Select
                      label="HSA plan type"
                      value={docs.hsaCoverageType ?? 'none'}
                      onChange={(e) =>
                        updateDocs((d) => ({
                          ...d,
                          hsaCoverageType: e.target.value as 'none' | 'self_only' | 'family',
                        }))
                      }
                      options={[
                        { value: 'none', label: 'No HSA' },
                        { value: 'self_only', label: 'Self only' },
                        { value: 'family', label: 'Family' },
                      ]}
                    />
                    <Input label="Personal HSA contributions" value={docs.hsaContributions ?? ''} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, hsaContributions: e.target.value }))} />
                    <Input label="Employer HSA (Code W)" value={docs.employerHsaContributions ?? ''} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, employerHsaContributions: e.target.value }))} />
                  </div>
                </details>

                <details>
                  <summary><strong>Form 1095-A (Marketplace health plan)</strong></summary>
                  <div className="row" style={{ marginTop: '0.5rem' }}>
                    <Input label="Enrollment premiums" hint="Column A total" value={docs.acaEnrollmentPremium ?? ''} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, acaEnrollmentPremium: e.target.value }))} />
                    <Input label="SLCSP benchmark premium" hint="Column B total" value={docs.acaSlcspPremium ?? ''} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, acaSlcspPremium: e.target.value }))} />
                    <Input label="Advance PTC paid" hint="Column C total" value={docs.acaAdvancePtc ?? ''} inputMode="decimal" onChange={(e) => updateDocs((d) => ({ ...d, acaAdvancePtc: e.target.value }))} />
                  </div>
                </details>
              </div>
            );
          })()}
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

        <DirectDepositSection
          value={form.directDeposit}
          errors={errors}
          disabled={locked}
          onChange={(next) => update((f) => ({ ...f, directDeposit: next }))}
        />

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
              <Badge tone={detail.status === 'ready' || detail.status === 'transmitted' || detail.status === 'accepted' ? 'success' : 'neutral'}>
                Ceremony: {detail.status}
              </Badge>{' '}
              <Link to={`/form8879/${detail.id}`}>Form 8879: signatures and the ERO PIN</Link>
            </p>
          </Card>
          {form.address.state.trim().toUpperCase() === 'PA' ? (
            <Card title="Pennsylvania PA-40 draft">
              {(() => {
                const paTaxableCents =
                  dollarsToCents(form.wages) +
                  dollarsToCents(form.interest) +
                  dollarsToCents(form.otherIncome);
                const paTaxCents = Math.round(paTaxableCents * 0.0307);
                const paWithheldCents = (form.sourceDocuments?.w2s ?? []).reduce(
                  (sum, w) => sum + (w.stateCode === 'PA' ? dollarsToCents(w.stateWithholding) : 0),
                  0,
                );
                const paWithheldText = formatCurrency(paWithheldCents);
                return (
                  <>
                    <ul>
                      <li>PA tax at 3.07%: {formatCurrency(paTaxCents)}</li>
                      <li>PA tax withheld: {paWithheldText}</li>
                    </ul>
                    <p>
                      <Link to={`/pa-return/${detail.id}`}>Open the Pennsylvania PA-40 record for this return</Link>
                    </p>
                  </>
                );
              })()}
            </Card>
          ) : null}

          {form.address.state.trim().toUpperCase() === 'MD' ? (
            <Card title="Maryland county tax">
              {intake.taxYear === 2026 ? (
                <p>
                  This is the federal figure only. Maryland has not published its 2026 resident booklet or tax table, and its own 2026 pages give two
                  different standard deductions, so the app does not figure 2026 Maryland tax yet.
                </p>
              ) : (
                <ul>
                  <li>County: {form.address.county || 'Not specified'}</li>
                  <li>Federal AGI: {money(detail.adjustedGrossIncome)}</li>
                </ul>
              )}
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

          {calculated ? (
            <ImmigrationTaxChecksCard
              taxYear={intake.taxYear}
              filingStatus={intake.filingStatus ?? 'single'}
              dependents={form.dependents}
              earnedIncomeCents={dollarsToCents(form.wages) ?? 0}
              agiCents={detail.adjustedGrossIncome ?? 0}
            />
          ) : null}

          {calculated ? (
            <FederalFormChecksCard
              taxYear={intake.taxYear}
              filingStatus={intake.filingStatus ?? 'single'}
              agiCents={detail.adjustedGrossIncome ?? 0}
              earnedIncomeCents={dollarsToCents(form.wages) ?? 0}
            />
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

          <Card title="Notify client">
            <p className="ui-hint" style={{ marginTop: 0 }}>
              Send a short status update using a safe preset message.
            </p>
            <div className="row">
              <Select
                label="Message"
                value={notifyTemplate}
                onChange={(e) => setNotifyTemplate(e.target.value)}
                options={[
                  { value: 'intake_received', label: 'Intake received' },
                  { value: 'documents_requested', label: 'Documents needed' },
                  { value: 'ready_for_review', label: 'Ready for quality review' },
                  { value: 'ready_to_sign', label: 'Ready to sign' },
                  { value: 'return_queued', label: 'Return queued' },
                  { value: 'return_accepted', label: 'Return accepted' },
                  { value: 'return_rejected_action_needed', label: 'Action needed (rejected)' },
                  { value: 'benefits_referral_ready', label: 'Benefits check ready' },
                ]}
              />
              <Select
                label="Channel"
                value={notifyChannel}
                onChange={(e) => setNotifyChannel(e.target.value)}
                options={[
                  { value: 'in_app', label: 'In-app inbox' },
                  { value: 'email_webhook', label: 'Email webhook' },
                  { value: 'sms_webhook', label: 'SMS webhook' },
                ]}
              />
              <Select
                label="Language"
                value={notifyLocale}
                onChange={(e) => setNotifyLocale(e.target.value)}
                options={[
                  { value: 'en', label: 'English' },
                  { value: 'es', label: 'Spanish' },
                ]}
              />
            </div>
            <div style={{ marginTop: '0.75rem' }}>
              <Button
                variant="secondary"
                loading={busy}
                onClick={() =>
                  run(async () => {
                    setNotifyStatus(null);
                    const res = await api.post<{ notification?: { deliveryStatus?: string } }>(
                      '/api/notifications',
                      {
                        intakeSessionId: intake.id,
                        returnId: detail.id,
                        templateKey: notifyTemplate,
                        channel: notifyChannel,
                        locale: notifyLocale,
                      },
                    );
                    const status = res?.notification?.deliveryStatus ?? 'recorded';
                    setNotifyStatus(
                      status === 'skipped_unconfigured'
                        ? 'Saved in inbox. Webhook sending is off.'
                        : `Update sent (${status}).`,
                    );
                  })
                }
              >
                Send status update
              </Button>
            </div>
            {notifyStatus ? (
              <p className="muted" style={{ marginTop: '0.5rem' }}>
                {notifyStatus}
              </p>
            ) : null}
          </Card>
        </>
      ) : null}
    </>
  );
}
