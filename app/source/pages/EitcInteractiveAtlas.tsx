import { useEffect, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Button, Card, Checkbox, Input, Select, Spinner } from '../components/ui-lite';
import { api, ApiError, errorMessage } from '../lib/api';

interface Row {
  qualifyingChildren: number;
  earnedIncomeLimit: number;
  maxCredit: number;
  phaseInRate: number;
  phaseOutRate: number;
  phaseOutStart: { joint: number; other: number };
  phaseOutEnd: { joint: number; other: number };
}
interface Atlas {
  taxYear: number;
  federal: Row[];
  investmentIncomeLimit: number;
  maryland: {
    stateNonrefundableRate: number;
    stateRefundableRate: number;
    unmarriedChildlessRate: number;
    localRateMultiplier: number;
  } | null;
  pennsylvaniaWorkingPennsylvaniansPercent: number | null;
}
interface Scenario {
  credit: number;
  reason: 'credit' | 'no_earned_income' | 'investment_income_over_limit' | 'income_over_limit';
  notice: string;
}

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const pct = (n: number) => `${(n * 100).toFixed(2).replace(/\.?0+$/, '')}%`;
const REASONS: Record<Scenario['reason'], string> = {
  credit: 'The credit is based on the published rates.',
  no_earned_income: 'No credit: there is no earned income.',
  investment_income_over_limit: 'No credit: investment income is over the limit.',
  income_over_limit: 'No credit: income is at or over the end of the phase-out.',
};

export default function EitcInteractiveAtlas() {
  const [year, setYear] = useState('2025');
  const [atlas, setAtlas] = useState<Atlas | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scenario, setScenario] = useState({ qualifyingChildren: '1', earnedIncome: '', adjustedGrossIncome: '', investmentIncome: '' });
  const [joint, setJoint] = useState(false);
  const [result, setResult] = useState<Scenario | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setAtlas(null);
    api
      .get<Atlas>(`/api/vita/eitc-atlas?taxYear=${year}`)
      .then((a) => !cancelled && setAtlas(a))
      .catch((e) => !cancelled && setError(errorMessage(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [year]);

  async function onCompute(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setScenarioError(null);
    setResult(null);
    const earned = Number(scenario.earnedIncome || 0);
    try {
      setResult(
        await api.post<Scenario>('/api/vita/eitc', {
          taxYear: Number(year),
          qualifyingChildren: Number(scenario.qualifyingChildren),
          marriedFilingJointly: joint,
          earnedIncome: earned,
          adjustedGrossIncome: Number(scenario.adjustedGrossIncome || earned),
          investmentIncome: Number(scenario.investmentIncome || 0),
        }),
      );
    } catch (err) {
      setScenarioError(err instanceof ApiError ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>Earned income credit reference - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Earned income credit reference</h1>
      <p className="muted">
        The federal earned income credit parameters for the tax year, read from the approved tax rules. For a filed
        return, use the IRS EIC Table in the Form 1040 instructions.
      </p>

      <Select
        label="Tax year"
        options={[
          { value: '2026', label: '2026' },
          { value: '2025', label: '2025' },
          { value: '2024', label: '2024' },
        ]}
        value={year}
        onChange={(e) => setYear(e.target.value)}
      />

      {loading ? <Spinner label="Loading the credit table" /> : null}
      {error ? (
        <Alert tone="danger" title="The table could not be loaded">
          <p>{error}</p>
        </Alert>
      ) : null}

      {atlas ? (
        <>
          <Card title={`Federal parameters for ${atlas.taxYear}`}>
            <div style={{ overflowX: 'auto' }}>
              <table className="ui-table">
                <caption className="visually-hidden">Federal earned income credit parameters by number of qualifying children</caption>
                <thead>
                  <tr>
                    <th scope="col">Children</th>
                    <th scope="col">Maximum credit</th>
                    <th scope="col">Credit rate</th>
                    <th scope="col">Earned income at maximum</th>
                    <th scope="col">Phase-out starts (joint / other)</th>
                    <th scope="col">Phase-out rate</th>
                    <th scope="col">Credit ends (joint / other)</th>
                  </tr>
                </thead>
                <tbody>
                  {atlas.federal.map((r) => (
                    <tr key={r.qualifyingChildren}>
                      <th scope="row">{r.qualifyingChildren === 3 ? '3 or more' : r.qualifyingChildren}</th>
                      <td>{usd(r.maxCredit)}</td>
                      <td>{pct(r.phaseInRate)}</td>
                      <td>{usd(r.earnedIncomeLimit)}</td>
                      <td>
                        {usd(r.phaseOutStart.joint)} / {usd(r.phaseOutStart.other)}
                      </td>
                      <td>{pct(r.phaseOutRate)}</td>
                      <td>
                        {usd(r.phaseOutEnd.joint)} / {usd(r.phaseOutEnd.other)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">Investment income limit: {usd(atlas.investmentIncomeLimit)}.</p>
          </Card>

          <Card title="State credits tied to the federal credit">
            <ul>
              <li>
                Pennsylvania Working Pennsylvanians Tax Credit:{' '}
                {atlas.pennsylvaniaWorkingPennsylvaniansPercent === null
                  ? 'not published for this year'
                  : `${atlas.pennsylvaniaWorkingPennsylvaniansPercent}% of the federal credit`}
                .
              </li>
              <li>
                Maryland:{' '}
                {atlas.maryland
                  ? `nonrefundable rate ${pct(atlas.maryland.stateNonrefundableRate)}, refundable rate ${pct(atlas.maryland.stateRefundableRate)}, childless unmarried rate ${pct(atlas.maryland.unmarriedChildlessRate)}.`
                  : 'not published for this year.'}
              </li>
            </ul>
          </Card>
        </>
      ) : null}

      <form onSubmit={onCompute} noValidate aria-label="Try an earned income credit scenario">
        <Card title="Try a scenario (practice numbers only)">
          <div className="row">
            <Select
              label="Qualifying children"
              options={[0, 1, 2, 3].map((n) => ({ value: String(n), label: n === 3 ? '3 or more' : String(n) }))}
              value={scenario.qualifyingChildren}
              onChange={(e) => setScenario((s) => ({ ...s, qualifyingChildren: e.target.value }))}
            />
            <Input label="Earned income" type="number" min="0" required value={scenario.earnedIncome} onChange={(e) => setScenario((s) => ({ ...s, earnedIncome: e.target.value }))} />
            <Input label="Adjusted gross income" hint="Leave blank to use earned income." type="number" min="0" value={scenario.adjustedGrossIncome} onChange={(e) => setScenario((s) => ({ ...s, adjustedGrossIncome: e.target.value }))} />
            <Input label="Investment income" type="number" min="0" value={scenario.investmentIncome} onChange={(e) => setScenario((s) => ({ ...s, investmentIncome: e.target.value }))} />
          </div>
          <Checkbox label="Married filing jointly" checked={joint} onChange={(e) => setJoint(e.target.checked)} />
          <Button type="submit" loading={busy} disabled={!scenario.earnedIncome || busy}>
            Find the credit
          </Button>
          {scenarioError ? (
            <Alert tone="danger" title="No result">
              <p>{scenarioError}</p>
            </Alert>
          ) : null}
          <div aria-live="polite" aria-atomic="true">
            {result ? (
              <div>
                <p>
                  <strong className="tabular-nums">{usd(result.credit)}</strong> - {REASONS[result.reason]}
                </p>
                <p className="muted">{result.notice}</p>
              </div>
            ) : null}
          </div>
        </Card>
      </form>
    </>
  );
}
