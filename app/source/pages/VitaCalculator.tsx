import { useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Button, Card, Input, Select, Spinner } from '../components/ui-lite';
import { api, ApiError, errorMessage } from '../lib/api';

interface Dependent {
  age: string;
  relationship: 'child' | 'other_dependent';
}

interface EstimateResponse {
  taxYear: number;
  federal: {
    totalIncome: number;
    adjustedGrossIncome: number;
    standardDeduction: number;
    taxableIncome: number;
    incomeTaxBeforeCredits: number;
    earnedIncomeCredit: number;
    childTaxCredit: number;
    totalFederalTax: number;
    federalWithholding: number;
    refundOrOwed: number;
  };
  citations: Array<{ id: string; citation: string; title: string; sourceUrl: string | null; approvalStatus: string }>;
  /** Tax year 2026 only: what Schedule 3-A changes. Whole dollars. */
  refundedCredits?: {
    ruleInForce: boolean;
    refundedPart: number;
    refundOrOwedIfPaidOut: number;
    refundOrOwedIfNotPaidOut: number;
  };
  warnings: string[];
  notice: string;
}

const FILING_STATUS = [
  { value: 'single', label: 'Single' },
  { value: 'married_joint', label: 'Married filing jointly' },
  { value: 'married_separate', label: 'Married filing separately' },
  { value: 'head_of_household', label: 'Head of household' },
];
const YEARS = [
  { value: '2026', label: '2026' },
  { value: '2025', label: '2025' },
  { value: '2024', label: '2024' },
];
const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const wholeDollars = (v: string) => (v.trim() === '' ? 0 : Number(v));

export default function VitaCalculator() {
  const [form, setForm] = useState({
    taxYear: '2025',
    filingStatus: 'single',
    taxpayerAge: '40',
    spouseAge: '',
    wages: '',
    spouseWages: '',
    federalWithholding: '',
    interestIncome: '',
    dividendIncome: '',
    selfEmploymentGross: '',
    selfEmploymentExpenses: '',
    educationExpenses: '',
  });
  const [dependents, setDependents] = useState<Dependent[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<EstimateResponse | null>(null);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setFieldErrors({});
    setResult(null);
    const joint = form.filingStatus === 'married_joint';
    const body = {
      taxYear: Number(form.taxYear),
      filingStatus: form.filingStatus,
      taxpayerAge: wholeDollars(form.taxpayerAge),
      ...(joint ? { spouseAge: wholeDollars(form.spouseAge) } : {}),
      dependents: dependents.map((d) => ({ age: wholeDollars(d.age), relationship: d.relationship })),
      wages: wholeDollars(form.wages),
      ...(joint ? { spouseWages: wholeDollars(form.spouseWages) } : {}),
      federalWithholding: wholeDollars(form.federalWithholding),
      interestIncome: wholeDollars(form.interestIncome),
      dividendIncome: wholeDollars(form.dividendIncome),
      selfEmploymentGross: wholeDollars(form.selfEmploymentGross),
      selfEmploymentExpenses: wholeDollars(form.selfEmploymentExpenses),
      educationExpenses: wholeDollars(form.educationExpenses),
    };
    try {
      setResult(await api.post<EstimateResponse>('/api/vita/estimate', body));
    } catch (err) {
      if (err instanceof ApiError && err.fields.length > 0) {
        setFieldErrors(Object.fromEntries(err.fields.map((f) => [f.field, f.message])));
        setError('Check the fields marked below.');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }

  const joint = form.filingStatus === 'married_joint';
  const money1 = (key: keyof typeof form, label: string, hint?: string) => (
    <Input
      label={label}
      hint={hint}
      type="number"
      inputMode="numeric"
      min="0"
      step="1"
      value={form[key]}
      error={fieldErrors[key]}
      onChange={set(key)}
    />
  );

  return (
    <>
      <Helmet>
        <title>Tax estimate - VITA Tax Filing</title>
        <meta name="description" content="A whole-dollar federal tax estimate for practice and screening." />
      </Helmet>
      <h1 className="page-title">Tax estimate</h1>
      <Alert tone="info" title="An estimate, not a return">
        <p>
          This tool estimates federal tax from the published tax-year rules. It saves nothing and sends nothing
          to the IRS. Use practice numbers only. Do not type a Social Security number or a name.
        </p>
      </Alert>

      <form onSubmit={onSubmit} noValidate aria-label="Tax estimate inputs">
        <Card title="Filing details">
          <div className="row">
            <Select label="Tax year" required options={YEARS} value={form.taxYear} error={fieldErrors.taxYear} onChange={set('taxYear')} />
            <Select label="Filing status" required options={FILING_STATUS} value={form.filingStatus} error={fieldErrors.filingStatus} onChange={set('filingStatus')} />
          </div>
          <p className="ui-hint" data-testid="state-support-note">
            This estimate is federal only. It needs no state or county, and the federal figures do not change with
            either. A Pennsylvania estimate is on its own page. Other states are not available yet.
          </p>
          <div className="row">
            <Input label="Your age" type="number" min="0" max="120" value={form.taxpayerAge} error={fieldErrors.taxpayerAge} onChange={set('taxpayerAge')} />
            {joint ? (
              <Input label="Spouse age" type="number" min="0" max="120" required value={form.spouseAge} error={fieldErrors.spouseAge} onChange={set('spouseAge')} />
            ) : null}
          </div>
        </Card>

        <Card title="Dependents">
          {dependents.length === 0 ? <p className="muted">No dependents added.</p> : null}
          {dependents.map((d, i) => (
            <div className="row" key={i} style={{ alignItems: 'flex-end' }}>
              <Input
                label={`Dependent ${i + 1} age`}
                type="number"
                min="0"
                max="120"
                value={d.age}
                error={fieldErrors[`dependents.${i}.age`]}
                onChange={(e) => setDependents((all) => all.map((x, j) => (j === i ? { ...x, age: e.target.value } : x)))}
              />
              <Select
                label={`Dependent ${i + 1} is`}
                options={[
                  { value: 'child', label: 'A qualifying child' },
                  { value: 'other_dependent', label: 'Another dependent' },
                ]}
                value={d.relationship}
                onChange={(e) =>
                  setDependents((all) => all.map((x, j) => (j === i ? { ...x, relationship: e.target.value as Dependent['relationship'] } : x)))
                }
              />
              <Button type="button" variant="secondary" onClick={() => setDependents((all) => all.filter((_, j) => j !== i))}>
                Remove dependent {i + 1}
              </Button>
            </div>
          ))}
          <Button type="button" variant="secondary" disabled={dependents.length >= 10} onClick={() => setDependents((all) => [...all, { age: '', relationship: 'child' }])}>
            Add a dependent
          </Button>
        </Card>

        <Card title="Income and payments (whole dollars)">
          <div className="row">
            {money1('wages', 'Your wages')}
            {joint ? money1('spouseWages', 'Spouse wages') : null}
            {money1('federalWithholding', 'Federal tax withheld')}
          </div>
          <div className="row">
            {money1('interestIncome', 'Interest income')}
            {money1('dividendIncome', 'Dividend income')}
            {money1('educationExpenses', 'Education expenses')}
          </div>
          <div className="row">
            {money1('selfEmploymentGross', 'Self-employment income')}
            {money1(
              'selfEmploymentExpenses',
              'Self-employment expenses',
              // Schedule C (2026) instructions, What's New: https://www.irs.gov/pub/irs-pdf/i1040sc.pdf
              form.taxYear === '2026' ? 'Business miles in 2026: 72.5 cents a mile through June 30 and 76 cents from July 1.' : undefined,
            )}
          </div>
        </Card>

        {error ? (
          <Alert tone="danger" title="The estimate could not be made">
            <p>{error}</p>
          </Alert>
        ) : null}
        <Button type="submit" disabled={loading}>
          {loading ? 'Estimating…' : 'Estimate tax'}
        </Button>
      </form>

      {loading ? <Spinner label="Estimating" /> : null}

      {result ? (
        <div aria-live="polite">
          <Card title={`Federal estimate for ${result.taxYear}`}>
            {result.warnings.map((w) => (
              <Alert key={w} tone="warning" title="Check this result">
                <p>{w}</p>
              </Alert>
            ))}
            <table className="ui-table">
              <caption className="visually-hidden">Federal tax estimate</caption>
              <tbody>
                {(
                  [
                    ['Total income', result.federal.totalIncome],
                    ['Adjusted gross income', result.federal.adjustedGrossIncome],
                    ['Standard deduction', result.federal.standardDeduction],
                    ['Taxable income', result.federal.taxableIncome],
                    ['Tax before credits', result.federal.incomeTaxBeforeCredits],
                    ['Earned income credit', result.federal.earnedIncomeCredit],
                    ['Child tax credit', result.federal.childTaxCredit],
                    ['Total federal tax', result.federal.totalFederalTax],
                    ['Federal tax withheld', result.federal.federalWithholding],
                  ] as const
                ).map(([label, value]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{money(value)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">
                    {result.federal.refundOrOwed >= 0 ? 'Estimated refund' : 'Estimated amount owed'}
                  </th>
                  <td>
                    <strong>{money(Math.abs(result.federal.refundOrOwed))}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
            {result.refundedCredits?.ruleInForce && result.refundedCredits.refundedPart > 0 ? (
              <Alert tone="warning" title="This refund depends on Schedule 3-A">
                <p>
                  {money(result.refundedCredits.refundedPart)} of the credits would be paid out. For 2026 that part goes only to filers who meet
                  the new rule and say so on Schedule 3-A, which is still an IRS draft. Without it the result is{' '}
                  {result.refundedCredits.refundOrOwedIfNotPaidOut >= 0 ? 'a refund of ' : 'an amount owed of '}
                  {money(Math.abs(result.refundedCredits.refundOrOwedIfNotPaidOut))}.
                </p>
              </Alert>
            ) : null}
            <p className="muted">{result.notice}</p>
          </Card>
          <Card title="Authority">
            {result.citations.some((c) => c.approvalStatus !== 'verified') ? (
              <p className="muted">
                These references have not been checked against the official text yet.
              </p>
            ) : null}
            <ul>
              {result.citations.map((c) => (
                <li key={c.id}>
                  {c.sourceUrl ? (
                    <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer">
                      {c.citation}
                    </a>
                  ) : (
                    c.citation
                  )}{' '}
                  - {c.title}
                  {c.approvalStatus !== 'verified' ? <> <Badge tone="warning">Not yet checked</Badge></> : null}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}
    </>
  );
}
