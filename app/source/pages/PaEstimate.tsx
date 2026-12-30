import { eFileIsOpenFor, PREPARED_TAX_YEARS } from '@shared/taxYears';
import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Button, Card, Checkbox, Input, Select, Spinner } from '../components/ui-lite';
import { api, ApiError, errorMessage } from '../lib/api';
import { Link } from '../lib/router';
import { emptyPaForm, paBodyFromForm, paFormFromInput, PA_MONEY_FIELDS as MONEY_FIELDS, type PaForm } from '../lib/paForm';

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
  jointIncome?: Record<'netBusinessProfit' | 'netGainFromProperty' | 'rentalRoyaltyIncome', { taxpayer: number; spouse: number; reported: number }>;
  citations: Array<{ id: string; citation: string; title: string; sourceUrl: string | null; approvalStatus: string }>;
  notice: string;
}

const YEARS = PREPARED_TAX_YEARS.map((year) => ({ value: String(year), label: String(year) }));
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

export default function PaEstimate({ returnId }: { returnId?: string } = {}) {
  const [form, setForm] = useState<PaForm>(emptyPaForm());
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PaEstimateResponse | null>(null);
  // Stored mode (a return is given): the saved record's id, or null when none exists yet.
  const [storedId, setStoredId] = useState<string | null>(null);
  const [storedLoaded, setStoredLoaded] = useState(!returnId);
  // On a return, the Pennsylvania record is for the year of that return.
  const [returnYear, setReturnYear] = useState<number | null>(null);
  const [downloadingXml, setDownloadingXml] = useState(false);
  const [xmlError, setXmlError] = useState<string | null>(null);

  useEffect(() => {
    if (!returnId) return;
    let active = true;
    api
      .get<{ paReturns: Array<{ id: string; input: unknown; result: PaEstimateResponse }>; federalTaxYear?: number }>(
        `/api/pa-returns?federalReturnId=${encodeURIComponent(returnId)}`,
      )
      .then((data) => {
        if (!active) return;
        const record = data.paReturns?.[0];
        if (record) {
          setStoredId(record.id);
          setForm(paFormFromInput(record.input));
          setResult(record.result);
        } else if (data.federalTaxYear) {
          setForm((f) => ({ ...f, taxYear: String(data.federalTaxYear) }));
        }
        setReturnYear(data.federalTaxYear ?? null);
        setStoredLoaded(true);
      })
      .catch((err) => {
        if (!active) return;
        setError(errorMessage(err));
        setStoredLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [returnId]);

  const set = (key: keyof PaForm) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  async function run(action: () => Promise<PaEstimateResponse>) {
    setLoading(true);
    setError(null);
    setFieldErrors({});
    setResult(null);
    try {
      setResult(await action());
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

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(() => api.post<PaEstimateResponse>('/api/vita/pa-estimate', paBodyFromForm(form)));
  }

  /** Saves the input on the return. The server computes the result again from it and stores both. */
  function onSave() {
    void run(async () => {
      const input = paBodyFromForm(form);
      const saved = storedId
        ? await api.put<{ paReturn: { id: string; result: PaEstimateResponse } }>(`/api/pa-returns/${storedId}`, { input })
        : await api.post<{ paReturn: { id: string; result: PaEstimateResponse } }>('/api/pa-returns', { federalReturnId: returnId, input });
      setStoredId(saved.paReturn.id);
      return saved.paReturn.result;
    });
  }

  const xmlOpen = eFileIsOpenFor(Number(form.taxYear));

  async function onDownloadXml() {
    if (!storedId) return;
    setDownloadingXml(true);
    setXmlError(null);
    let url: string | null = null;
    try {
      const blob = await api.download(`/api/pa-returns/${encodeURIComponent(storedId)}/xml`, {
        headers: { Accept: 'application/xml' },
      });
      url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `pa40-${form.taxYear}-draft.xml`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setXmlError(errorMessage(err));
    } finally {
      if (url) URL.revokeObjectURL(url);
      setDownloadingXml(false);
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
        <title>PA tax estimate - VITA Tax Filing</title>
        <meta name="description" content="A whole-dollar Pennsylvania tax estimate for practice and screening." />
      </Helmet>
      {returnId ? (
        <p>
          <Link to="/prepare">Back to the intakes</Link>
        </p>
      ) : null}
      <h1 className="page-title">Pennsylvania tax estimate</h1>
      {returnId ? (
        <Alert tone="info" title={storedId ? 'Saved on this return' : 'No Pennsylvania record is saved on this return yet'}>
          <p>
            Saving keeps these figures as a draft on the return, and the server works out the result again from them.
            Nothing is sent to the state or the IRS. Use practice numbers only. Do not type a Social Security number
            or a name.
          </p>
        </Alert>
      ) : (
        <Alert tone="info" title="An estimate, not a return">
          <p>
            This tool estimates Pennsylvania income tax and, if you tick the box, the Philadelphia wage tax. It saves
            nothing and sends nothing to the state or the IRS. Use practice numbers only. Do not type a Social Security
            number or a name.
          </p>
        </Alert>
      )}
      {!storedLoaded ? <Spinner label="Loading the saved Pennsylvania record" /> : null}

      <form onSubmit={onSubmit} noValidate aria-label="Pennsylvania tax estimate inputs">
        <Card title="Tax year">
          <div className="row">
            <Select label="Tax year" required options={returnYear ? YEARS.filter((y) => y.value === String(returnYear)) : YEARS} value={form.taxYear} error={fieldErrors.taxYear} onChange={set('taxYear')} />
          </div>
          {form.taxYear === '2026' ? (
            <Alert tone="warning" title="Pennsylvania's 2026 forms are not out yet">
              <p>
                The 2026 rate, the tax forgiveness amounts and the Working Pennsylvanians credit come from official Pennsylvania and Philadelphia
                pages and the law, read December 26, 2026. The 2026 PA-40 booklet and Schedule SP were not posted. Check these figures against them
                before a 2026 return is filed.
              </p>
              <p>
                The Working Pennsylvanians credit is 10% of the federal earned income credit the taxpayer received. Pennsylvania has not said how it
                works when part of the federal credit is not paid out under the new Schedule 3-A.
              </p>
            </Alert>
          ) : null}
        </Card>

        <Card title="PA income by type (whole dollars)">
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

        <Card title="Married filing jointly: the spouse's own amounts">
          <Checkbox
            label="Enter the spouse's net profit or loss separately"
            checked={form.includeSpouse}
            onChange={(e) => setForm((f) => ({ ...f, includeSpouse: e.target.checked }))}
          />
          <p className="muted">
            PA does not let spouses offset each other's income and losses. Two incomes add. Two losses add. Income and a
            loss: only the income is reported (2025 PA-40 instructions, &quot;Joint Income - Joint Returns&quot;). When this is ticked, the
            three lines above (business, property gain, rents) are the taxpayer&apos;s own amounts.
          </p>
          {form.includeSpouse ? (
            <div className="row">
              {money1('spouseNetBusinessProfit', "Spouse's net business profit", 'A loss may be negative.', true)}
              {money1('spouseNetGainFromProperty', "Spouse's net gain from sale of property", 'A loss may be negative.', true)}
              {money1('spouseRentalRoyaltyIncome', "Spouse's rents, royalties, patents", 'A loss may be negative.', true)}
            </div>
          ) : null}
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
        {xmlError ? (
          <Alert tone="danger" title="Could not download PA-40 XML">
            <p>{xmlError}</p>
          </Alert>
        ) : null}
        <div className="row">
          <Button type="submit" variant={returnId ? 'secondary' : undefined} disabled={loading || !storedLoaded || !form.filingCategory}>
            {loading ? 'Working…' : 'Estimate Pennsylvania tax'}
          </Button>
          {returnId ? (
            <Button type="button" onClick={onSave} disabled={loading || !storedLoaded || !form.filingCategory}>
              Save to the return
            </Button>
          ) : null}
          {returnId && storedId ? (
            <Button
              type="button"
              variant="secondary"
              loading={downloadingXml}
              disabled={loading || !storedLoaded || downloadingXml || !xmlOpen}
              onClick={onDownloadXml}
            >
              Download PA-40 draft XML
            </Button>
          ) : null}
        </div>
        {returnId && storedId && !xmlOpen ? (
          <p className="muted">
            PA-40 draft XML is not available for {form.taxYear} until Pennsylvania releases its {form.taxYear} forms.
          </p>
        ) : null}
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
                  <th scope="row">
                    {result.pennsylvania.refund >= 0 ? 'Estimated refund' : 'Estimated amount owed'}
                  </th>
                  <td>
                    <strong>{money(Math.abs(result.pennsylvania.refund))}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="muted">{result.notice}</p>
          </Card>
          {result.jointIncome ? (
            <Card title="Joint income, by spouse">
              <table className="ui-table">
                <caption className="visually-hidden">Taxpayer and spouse amounts and the line reported</caption>
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">Taxpayer</th>
                    <th scope="col">Spouse</th>
                    <th scope="col">Reported on the PA-40</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['Net business profit (line 4)', result.jointIncome.netBusinessProfit],
                      ['Net gain from property (line 5)', result.jointIncome.netGainFromProperty],
                      ['Rents, royalties, patents (line 6)', result.jointIncome.rentalRoyaltyIncome],
                    ] as const
                  ).map(([label, line]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td>{money(line.taxpayer)}</td>
                      <td>{money(line.spouse)}</td>
                      <td>
                        <strong>{money(line.reported)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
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
            {result.citations.some((c) => c.approvalStatus !== 'verified') ? (
              <p className="muted">These references have not been checked against the official text yet.</p>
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
