import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { US_STATES } from '@shared/usStates';
import { storedForm1040For2025 } from '@shared/form1040For2025';
import { storedForm1040For2026 } from '@shared/form1040For2026';
import { Alert, Badge, Button, Card, Checkbox, Input, Select, Spinner, useToast } from '../components/ui-lite';
import DirectDepositSection from '../components/DirectDepositSection';
import Form1040Lines2025 from '../components/Form1040Lines2025';
import Form1040Lines2026 from '../components/Form1040Lines2026';
import { api, errorMessage } from '../lib/api';
import { formatCurrency } from '../lib/format';
import { readinessLabel } from '../lib/readinessLabels';
import { useI18n } from '../lib/i18n';
import {
  emptySourceDocuments,
  emptyW2Entry,
  formFromSources,
  isJoint,
  rollUpSourceDocuments,
  toForm1040Data,
  validateForm,
  type FormErrors,
  type IntakeRow,
  type ReturnForm,
  type SourceDocumentsForm,
} from '../lib/returnForm';

interface DiyReturnDetail {
  id: string;
  taxYear: number;
  filingStatus: string | null;
  efileStatus: string;
  adjustedGrossIncome: number | null;
  taxableIncome: number | null;
  totalTax: number | null;
  refundAmount: number | null;
  form1040Data: Record<string, unknown> | null;
}

interface PinStatus {
  taxpayerSigned: boolean;
  spouseRequired: boolean;
  spouseSigned: boolean;
  readyToQueue: boolean;
  missing: string[];
}

export default function DiyPrepareReturn({ intakeId }: { intakeId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taxYear, setTaxYear] = useState<2025 | 2026>(2025);
  const [filingStatus, setFilingStatus] = useState<string>('single');
  const [detail, setDetail] = useState<DiyReturnDetail | null>(null);
  const [form, setForm] = useState<ReturnForm | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [pinStatus, setPinStatus] = useState<PinStatus | null>(null);
  const [pin, setPin] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [priorYearAgi, setPriorYearAgi] = useState('0');
  const [typedName, setTypedName] = useState('');
  const [agreed, setAgreed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const intakeRes = await api.get<{
        session?: {
          taxYear?: number;
          primaryFirstName?: string | null;
          primaryLastName?: string | null;
          maritalStatusDec31?: string | null;
          metadata?: { dependents?: number; income?: { wages?: number; interest?: number; otherIncome?: number } };
        };
      }>(`/api/intake/${intakeId}`);
      const s = intakeRes.session ?? {};
      const year = s.taxYear === 2026 ? 2026 : 2025;
      setTaxYear(year);
      setFilingStatus(s.maritalStatusDec31 || 'single');
      const row: IntakeRow = {
        primaryFirstName: s.primaryFirstName ?? null,
        primaryLastName: s.primaryLastName ?? null,
        filingStatus: s.maritalStatusDec31 ?? 'single',
        state: null,
        income: {
          wages: s.metadata?.income?.wages ?? 0,
          interest: s.metadata?.income?.interest ?? 0,
          otherIncome: s.metadata?.income?.otherIncome ?? 0,
        },
        prefill: null,
      };
      const retRes = await api.post<{ return: DiyReturnDetail }>('/api/diy/returns', {
        intakeSessionId: intakeId,
        taxYear: year,
        filingStatus: s.maritalStatusDec31 || 'single',
      });
      setDetail(retRes.return);
      setForm(formFromSources(row, retRes.return.form1040Data));
      const status = await api.get<PinStatus>(`/api/diy/returns/${retRes.return.id}/self-select-pin`);
      setPinStatus(status);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [intakeId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner label="Loading DIY return" />;
  if (error || !form || !detail) {
    return (
      <Alert tone="danger" title="Could not open DIY return">
        {error ?? 'Return not found.'}
      </Alert>
    );
  }

  const locked = ['queued', 'transmitted', 'accepted'].includes(detail.efileStatus);
  const joint = isJoint(filingStatus);
  const figures2025 = storedForm1040For2025(detail.form1040Data);
  const figures2026 = storedForm1040For2026(detail.form1040Data);
  const fallbackDocs = (): SourceDocumentsForm => ({
    ...emptySourceDocuments(),
    w2s: [{ ...emptyW2Entry(), wages: form.wages, federalWithholding: form.federalWithholding }],
    interest1099Int: form.interest,
    retirement1099R: form.otherIncome,
  });
  const docs = form.sourceDocuments ?? fallbackDocs();
  const updateDocs = (fn: (d: SourceDocumentsForm) => SourceDocumentsForm) =>
    setForm((current) => {
      if (!current) return current;
      const nextDocs = fn(current.sourceDocuments ?? fallbackDocs());
      return { ...current, sourceDocuments: nextDocs, ...rollUpSourceDocuments(nextDocs) };
    });

  async function saveReturn(calculateAfter: boolean) {
    if (!form || !detail) return;
    const found = validateForm(form, filingStatus);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      toast.error('Check the highlighted fields.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = toForm1040Data(form, filingStatus);
      const saved = await api.put<{ return: DiyReturnDetail }>(`/api/diy/returns/${detail.id}`, {
        filingStatus,
        form1040Data: { ...payload, filingMode: 'diy' },
      });
      setDetail(saved.return);
      if (calculateAfter) {
        const calcRes = await api.post<{ return: DiyReturnDetail; xmlBuilt: boolean; xmlErrors: string[] }>(
          `/api/diy/returns/${detail.id}/calculate`,
          {},
        );
        setDetail(calcRes.return);
        const status = await api.get<PinStatus>(`/api/diy/returns/${detail.id}/self-select-pin`);
        setPinStatus(status);
        toast.success(calcRes.xmlBuilt ? 'Calculated and ready to sign.' : 'Calculated. Check missing fields.');
      } else {
        toast.success('Saved.');
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function signWithPin() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/diy/returns/${detail.id}/self-select-pin`, {
        pin,
        birthDate,
        priorYearAgiDollars: Number(priorYearAgi || 0),
        typedName,
        agreedToEfile: agreed,
      });
      const status = await api.get<PinStatus>(`/api/diy/returns/${detail.id}/self-select-pin`);
      setPinStatus(status);
      setPin('');
      toast.success('Self-Select PIN saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function queueReturn() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/diy/returns/${detail.id}/submit`, {});
      const refreshed = await api.get<{ return: DiyReturnDetail }>(`/api/diy/returns/${detail.id}`);
      setDetail(refreshed.return);
      toast.success('Return queued.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>{t('diyTitle')} - {t('brandTitle')}</title>
      </Helmet>
      <h1 className="page-title">{t('diyTitle')} ({taxYear})</h1>
      <p className="muted">
        {t('diySubtitle')}
      </p>
      {error ? (
        <Alert tone="danger" title="Action could not finish">
          {error}
        </Alert>
      ) : null}

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void saveReturn(true);
        }}
      >
        <Card title="Your details">
          <div className="row">
            <Input label="First name" value={form.taxpayer.firstName} error={errors['taxpayer.firstName']} onChange={(e) => setForm({ ...form, taxpayer: { ...form.taxpayer, firstName: e.target.value } })} />
            <Input label="Last name" value={form.taxpayer.lastName} error={errors['taxpayer.lastName']} onChange={(e) => setForm({ ...form, taxpayer: { ...form.taxpayer, lastName: e.target.value } })} />
            <Input label="SSN" hint="Use 900-70-XXXX for tests" value={form.taxpayer.ssn} error={errors['taxpayer.ssn']} onChange={(e) => setForm({ ...form, taxpayer: { ...form.taxpayer, ssn: e.target.value } })} />
            <Input label="Age" inputMode="numeric" value={form.taxpayer.age} error={errors['taxpayer.age']} onChange={(e) => setForm({ ...form, taxpayer: { ...form.taxpayer, age: e.target.value } })} />
          </div>
          {joint ? (
            <div className="row" style={{ marginTop: '0.75rem' }}>
              <Input label="Spouse first name" value={form.spouse.firstName} error={errors['spouse.firstName']} onChange={(e) => setForm({ ...form, spouse: { ...form.spouse, firstName: e.target.value } })} />
              <Input label="Spouse last name" value={form.spouse.lastName} error={errors['spouse.lastName']} onChange={(e) => setForm({ ...form, spouse: { ...form.spouse, lastName: e.target.value } })} />
              <Input label="Spouse SSN" value={form.spouse.ssn} error={errors['spouse.ssn']} onChange={(e) => setForm({ ...form, spouse: { ...form.spouse, ssn: e.target.value } })} />
              <Input label="Spouse age" inputMode="numeric" value={form.spouse.age} error={errors['spouse.age']} onChange={(e) => setForm({ ...form, spouse: { ...form.spouse, age: e.target.value } })} />
            </div>
          ) : null}
          <div className="row" style={{ marginTop: '0.75rem' }}>
            <Input label="Street address" value={form.address.street} error={errors['address.street']} onChange={(e) => setForm({ ...form, address: { ...form.address, street: e.target.value } })} />
            <Input label="City" value={form.address.city} error={errors['address.city']} onChange={(e) => setForm({ ...form, address: { ...form.address, city: e.target.value } })} />
            <Select
              label="State"
              placeholder="Choose a state"
              options={US_STATES.map((st) => ({ value: st.code, label: `${st.code}, ${st.name}` }))}
              value={form.address.state.trim().toUpperCase()}
              error={errors['address.state']}
              onChange={(e) => setForm({ ...form, address: { ...form.address, state: e.target.value } })}
            />
            <Input label="ZIP code" inputMode="numeric" maxLength={5} value={form.address.zipCode} error={errors['address.zipCode']} onChange={(e) => setForm({ ...form, address: { ...form.address, zipCode: e.target.value } })} />
            {form.address.state.trim().toUpperCase() === 'MD' ? (
              <Input label="Maryland county" value={form.address.county} error={errors['address.county']} onChange={(e) => setForm({ ...form, address: { ...form.address, county: e.target.value } })} />
            ) : null}
          </div>
        </Card>

        <Card title="Income and adjustments">
          <div className="row">
            <Input label="W-2 wages" hint="Box 1" inputMode="decimal" value={docs.w2s[0]?.wages ?? ''} error={errors.wages} onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((w, i) => (i === 0 ? { ...w, wages: e.target.value } : w)) }))} />
            <Input label="Federal tax withheld" hint="Box 2" inputMode="decimal" value={docs.w2s[0]?.federalWithholding ?? ''} error={errors.federalWithholding} onChange={(e) => updateDocs((d) => ({ ...d, w2s: d.w2s.map((w, i) => (i === 0 ? { ...w, federalWithholding: e.target.value } : w)) }))} />
            <Input label="1099-INT interest" inputMode="decimal" value={docs.interest1099Int} error={errors.interest} onChange={(e) => updateDocs((d) => ({ ...d, interest1099Int: e.target.value }))} />
            <Input label="SSA-1099 Social Security" inputMode="decimal" value={docs.ssa1099} onChange={(e) => updateDocs((d) => ({ ...d, ssa1099: e.target.value }))} />
            <Input label="Traditional IRA" inputMode="decimal" value={docs.iraDeduction} onChange={(e) => updateDocs((d) => ({ ...d, iraDeduction: e.target.value }))} />
            <Input label="Student loan interest" inputMode="decimal" value={docs.studentLoanInterest} onChange={(e) => updateDocs((d) => ({ ...d, studentLoanInterest: e.target.value }))} />
          </div>
        </Card>

        <DirectDepositSection
          value={form.directDeposit}
          errors={errors}
          disabled={locked}
          onChange={(next) => setForm({ ...form, directDeposit: next })}
        />

        <div className="row" style={{ margin: '1rem 0' }}>
          <Button type="button" variant="secondary" loading={busy} disabled={locked} onClick={() => void saveReturn(false)}>
            Save draft
          </Button>
          <Button type="submit" loading={busy} disabled={locked}>
            Save and calculate
          </Button>
        </div>
      </form>

      <Card title="Return summary">
        <p>
          <Badge tone={locked ? 'success' : 'neutral'}>Status: {detail.efileStatus}</Badge>
        </p>
        {figures2026 ? (
          <Form1040Lines2026 figures={figures2026} />
        ) : figures2025 ? (
          <Form1040Lines2025 figures={figures2025} />
        ) : detail.adjustedGrossIncome !== null ? (
          <ul>
            <li>Adjusted gross income: {formatCurrency(detail.adjustedGrossIncome)}</li>
            <li>Taxable income: {formatCurrency(detail.taxableIncome ?? 0)}</li>
            <li>Total tax: {formatCurrency(detail.totalTax ?? 0)}</li>
            <li>Refund: {formatCurrency(detail.refundAmount ?? 0)}</li>
          </ul>
        ) : (
          <p>Calculate your return to see the summary.</p>
        )}
      </Card>

      <Card title="Sign with Self-Select PIN">
        <p className="muted">Enter your 5-digit PIN, birth date, and last year AGI to sign.</p>
        <div className="row">
          <Input label="5-digit PIN" inputMode="numeric" maxLength={5} type="password" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
          <Input label="Birth date" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
          <Input label="Prior-year AGI (dollars)" inputMode="decimal" value={priorYearAgi} onChange={(e) => setPriorYearAgi(e.target.value)} />
          <Input label="Typed full name" autoComplete="name" value={typedName} onChange={(e) => setTypedName(e.target.value)} />
        </div>
        <div style={{ marginTop: '0.75rem' }}>
          <Checkbox
            label="I agree to e-file this return and confirm my answers."
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
        </div>
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <Button type="button" loading={busy} disabled={locked || !agreed || pin.length !== 5 || !birthDate || !typedName.trim()} onClick={() => void signWithPin()}>
            Sign DIY return
          </Button>
          <Button type="button" variant="secondary" loading={busy} disabled={locked || !pinStatus?.readyToQueue} onClick={() => void queueReturn()}>
            Queue for e-file
          </Button>
        </div>
        {pinStatus && !pinStatus.readyToQueue && pinStatus.missing.length > 0 ? (
          <ul style={{ marginTop: '0.75rem' }}>
            {pinStatus.missing.map((code) => (
              <li key={code}>{readinessLabel(code)}</li>
            ))}
          </ul>
        ) : null}
      </Card>
    </>
  );
}
