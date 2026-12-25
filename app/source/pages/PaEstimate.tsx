import { Fragment, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Button, Card, Checkbox, Input, Select, Spinner } from '../components/ui-lite';
import { api, ApiError, errorMessage } from '../lib/api';

interface PaEstimateResponse {
  taxYear: number;
  pennsylvania: {
    income: { totalPAIncome: number };
    paStateTax: number;
    paFlatTaxRate: number;
    paResidentCredit: number;
    credits: { paTaxForgiveness: number; workingPennsylvaniansTaxCredit: number; totalCredits: number; forgivenessPct: number };
    taxAfterCredits: number;
    paWithholding: number;
    estimatedPayments: number;
    totalPayments: number;
    refund: number;
  };
  philadelphia?: {
    taxableWages: number;
    rate: number;
    grossWageTaxLiability: number;
    wageTaxWithheld: number;
    balanceDueOrRefund: number;
    isResident: boolean;
  };
  citations: Array<{ id: string; citation: string; title: string; sourceUrl: string | null; approvalStatus: string }>;
  notice: string;
}

const YEARS = [{ value: '2025', label: '2025' }];
const FILING_CATEGORY = [
  { value: 'unmarried_separated_deceased', label: 'Unmarried, separated or spouse deceased' },
  { value: 'married', label: 'Married' },
];
const CHILDREN = Array.from({ length: 10 }, (_, n) => ({ value: String(n), label: String(n) }));
const PHILLY_STATUS = [
  { value: 'resident', label: 'Philadelphia resident' },
  { value: 'nonresident', label: 'Works in Philadelphia, lives elsewhere' },
];
const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const wholeDollars = (v: string) => (v.trim() === '' ? 0 : Number(v));

const MONEY_FIELDS = [
  ['compensationIncome', 'Compensation (wages)'],
  ['interestIncome', 'Interest income'],
  ['dividendIncome', 'Dividend income'],
  ['netBusinessProfit', 'Net business profit'],
  ['netGainFromProperty', 'Net gain from sale of property'],
  ['rentalRoyaltyIncome', 'Rents, royalties, patents'],
  ['estateTrustIncome', 'Estate and trust income'],
  ['gamblingWinnings', 'Gambling and lottery winnings'],
] as const;

export default function PaEstimate() {
  const [form, setForm] = useState({
    taxYear: '2025',
    compensationIncome: '',
    interestIncome: '',
    dividendIncome: '',
    netBusinessProfit: '',
    netGainFromProperty: '',
    rentalRoyaltyIncome: '',
    estateTrustIncome: '',
    gamblingWinnings: '',
    paWithholding: '',
    estimatedPayments: '',
    paResidentCredit: '0',
    federalEarnedIncomeCredit: '0',
    eligibilityIncomeDollars: '',
    filingCategory: '',
    dependentChildren: '0',
    includePhiladelphia: false,
    phillyStatus: 'resident',
    wagesBeforeJuly1: '',
    wagesOnOrAfterJuly1: '',
    wageTaxWithheld: '',
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PaEstimateResponse | null>(null);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setFieldErrors({});
    setResult(null);
    const body = {
      taxYear: Number(form.taxYear),
      ...Object.fromEntries(MONEY_FIELDS.map(([key]) => [key, wholeDollars(form[key])])),
      paWithholding: wholeDollars(form.paWithholding),
      estimatedPayments: wholeDollars(form.estimatedPayments),
      paResidentCredit: wholeDollars(form.paResidentCredit),
      federalEarnedIncomeCredit: wholeDollars(form.federalEarnedIncomeCredit),
      taxForgiveness: {
        eligibilityIncomeDollars: wholeDollars(form.eligibilityIncomeDollars),
        filingCategory: form.filingCategory,
        dependentChildren: Number(form.dependentChildren),
      },
      ...(form.includePhiladelphia
        ? {
            philadelphia: {
              resident: form.phillyStatus === 'resident',
              wagesBeforeJuly1: wholeDollars(form.wagesBeforeJuly1),
              wagesOnOrAfterJuly1: wholeDollars(form.wagesOnOrAfterJuly1),
              wageTaxWithheld: wholeDollars(form.wageTaxWithheld),
            },
          }
        : {}),
    };
    try {
      setResult(await api.post<PaEstimateResponse>('/api/vita/pa-estimate', body));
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

  const money1 = (key: keyof typeof form, label: string, hint?: string, allowLoss = false) => (
    <Input
      label={label}
      hint={hint}
      type="number"
      inputMode="numeric"
      min={allowLoss ? undefined : '0'}
      step="1"
      value={String(form[key])}
      error={fieldErrors[key]}
      onChange={set(key)}
    />
  );

  return (
    <>
      <Helmet>
        <title>Pennsylvania tax estimate - VITA Tax Filing</title>
        <meta name="description" content="A whole-dollar Pennsylvania tax estimate for practice and screening." />
      </Helmet>
      <h1 className="page-title">Pennsylvania tax estimate</h1>
      <Alert tone="info" title="An estimate, not a return">
        <p>
          This tool estimates Pennsylvania income tax and, if you tick the box, the Philadelphia wage tax. It saves
          nothing and sends nothing to the state or the IRS. Use practice numbers only. Do not type a Social Security
          number or a name.
        </p>
      </Alert>

      <form onSubmit={onSubmit} noValidate aria-label="Pennsylvania tax estimate inputs">
        <Card title="Tax year">
          <div className="row">
            <Select label="Tax year" required options={YEARS} value={form.taxYear} error={fieldErrors.taxYear} onChange={set('taxYear')} />
          </div>
        </Card>

        <Card title="Pennsylvania income by class (whole dollars)">
          <p className="muted">
            PA keeps the classes apart. A loss counts only inside its own class and never reduces another class. Enter a loss as a negative number on the three lines that allow one (net business profit, net gain from property, rents and royalties).
          </p>
          <div className="row">
            {MONEY_FIELDS.slice(0, 3).map(([key, label]) => (
              <Fragment key={key}>{money1(key, label)}</Fragment>
            ))}
          </div>
          <div className="row">
            {MONEY_FIELDS.slice(3, 6).map(([key, label]) => (
              <Fragment key={key}>{money1(key, label, 'A loss may be negative.', true)}</Fragment>
            ))}
          </div>
          <div className="row">
            {MONEY_FIELDS.slice(6).map(([key, label]) => (
              <Fragment key={key}>{money1(key, label)}</Fragment>
            ))}
          </div>
        </Card>

        <Card title="Payments and credits (whole dollars)">
          <div className="row">
            {money1('paWithholding', 'PA tax withheld')}
            {money1('estimatedPayments', 'Estimated payments')}
            {money1('paResidentCredit', 'Resident credit (PA-40 line 22)', 'Enter 0 if none.')}
          </div>
          <div className="row">
            {money1('federalEarnedIncomeCredit', 'Federal earned income credit', 'From the federal return or estimate. Enter 0 if none.')}
          </div>
        </Card>

        <Card title="Tax forgiveness (Schedule SP)">
          <div className="row">
            <Select
              label="Schedule SP filing category"
              required
              placeholder="Choose a category"
              options={FILING_CATEGORY}
              value={form.filingCategory}
              error={fieldErrors['taxForgiveness.filingCategory']}
              onChange={set('filingCategory')}
            />
            <Select
              label="Dependent children claimed"
              options={CHILDREN}
              value={form.dependentChildren}
              error={fieldErrors['taxForgiveness.dependentChildren']}
              onChange={set('dependentChildren')}
            />
            {money1('eligibilityIncomeDollars', 'Schedule SP eligibility income', 'Schedule SP line 11, whole dollars.')}
          </div>
        </Card>

        <Card title="Philadelphia wage tax">
          <Checkbox
            label="Include Philadelphia wage tax"
            checked={form.includePhiladelphia}
            onChange={(e) => setForm((f) => ({ ...f, includePhiladelphia: e.target.checked }))}
          />
          {form.includePhiladelphia ? (
            <div className="row">
              <Select label="Philadelphia status" options={PHILLY_STATUS} value={form.phillyStatus} onChange={set('phillyStatus')} />
              {money1('wagesBeforeJuly1', 'Philadelphia wages before July 1')}
              {money1('wagesOnOrAfterJuly1', 'Philadelphia wages from July 1')}
              {money1('wageTaxWithheld', 'Philadelphia wage tax withheld')}
            </div>
          ) : null}
        </Card>

        {error ? (
          <Alert tone="danger" title="The estimate could not be made">
            <p>{error}</p>
          </Alert>
        ) : null}
        <Button type="submit" disabled={loading || !form.filingCategory}>
          {loading ? 'Estimating…' : 'Estimate Pennsylvania tax'}
        </Button>
      </form>

      {loading ? <Spinner label="Estimating" /> : null}

      {result ? (
        <div aria-live="polite">
          <Card title={`Pennsylvania estimate for ${result.taxYear}`}>
            <table className="ui-table">
              <caption className="visually-hidden">Pennsylvania tax estimate</caption>
              <tbody>
                {(
                  [
                    ['Pennsylvania taxable income', result.pennsylvania.income.totalPAIncome],
                    ['Tax at the flat rate', result.pennsylvania.paStateTax],
                    ['Resident credit', result.pennsylvania.paResidentCredit],
                    ['Tax forgiveness', result.pennsylvania.credits.paTaxForgiveness],
                    ['Tax after credits', result.pennsylvania.taxAfterCredits],
                    ['Working Pennsylvanians credit', result.pennsylvania.credits.workingPennsylvaniansTaxCredit],
                    ['PA tax withheld', result.pennsylvania.paWithholding],
                    ['Estimated payments', result.pennsylvania.estimatedPayments],
                  ] as const
                ).map(([label, value]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{money(value)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">{result.pennsylvania.refund >= 0 ? 'Estimated refund' : 'Estimated amount owed'}</th>
                  <td>
                    <strong>{money(Math.abs(result.pennsylvania.refund))}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="muted">{result.notice}</p>
          </Card>
          {result.philadelphia ? (
            <Card title="Philadelphia wage tax">
              <table className="ui-table">
                <caption className="visually-hidden">Philadelphia wage tax estimate</caption>
                <tbody>
                  <tr>
                    <th scope="row">Wages taxed</th>
                    <td>{money(result.philadelphia.taxableWages)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Wage tax</th>
                    <td>{money(result.philadelphia.grossWageTaxLiability)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Wage tax withheld</th>
                    <td>{money(result.philadelphia.wageTaxWithheld)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{result.philadelphia.balanceDueOrRefund >= 0 ? 'Wage tax refund' : 'Wage tax owed'}</th>
                    <td>
                      <strong>{money(Math.abs(result.philadelphia.balanceDueOrRefund))}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
            </Card>
          ) : null}
          <Card title="Authority">
            <p className="muted">These references have not been checked against the official text yet.</p>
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
                  - {c.title} <Badge tone="warning">Not yet checked</Badge>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}
    </>
  );
}
