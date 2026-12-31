import { useEffect, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { PREPARED_TAX_YEARS } from '@shared/taxYears';
import { Alert, Button, Card, Input, Select, Spinner } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { formatCurrency } from '../lib/format';

interface QueueIntakeItem {
  id: string;
  taxYear: number;
  primaryFirstName: string | null;
  primaryLastName: string | null;
}

interface LookupResponse {
  match: boolean;
  priorSessionId?: string;
}

interface PriorYearSummary {
  sessionId: string;
  taxYear: number;
  firstName: string | null;
  lastName: string | null;
  filingStatus: string | null;
  dependents: number | null;
  income: { wages: number; interest: number; otherIncome: number } | null;
}

const FILING_STATUS_LABELS: Record<string, string> = {
  single: 'Single',
  married_joint: 'Married filing jointly',
  married_separate: 'Married filing separately',
  head_of_household: 'Head of household',
};

const YEAR_OPTIONS = PREPARED_TAX_YEARS.map((year) => ({
  value: String(year),
  label: String(year),
}));

function intakeDisplayName(item: QueueIntakeItem): string {
  return [item.primaryFirstName, item.primaryLastName].filter(Boolean).join(' ') || 'Unnamed household';
}

export default function CarryforwardLookup() {
  // Card 1: returning-client lookup
  const [taxYear, setTaxYear] = useState(String(PREPARED_TAX_YEARS[0]));
  const [lookupSsn, setLookupSsn] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<{
    match: boolean;
    searchedYear: number;
    priorSessionId?: string;
  } | null>(null);

  const [priorBusy, setPriorBusy] = useState(false);
  const [priorError, setPriorError] = useState<string | null>(null);
  const [priorSummary, setPriorSummary] = useState<PriorYearSummary | null>(null);

  // Card 2: blind-index enrollment for an intake session
  const [sessions, setSessions] = useState<QueueIntakeItem[] | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [indexSsn, setIndexSsn] = useState('');
  const [indexBusy, setIndexBusy] = useState(false);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [indexSavedYear, setIndexSavedYear] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<{ sessions: QueueIntakeItem[] }>('/api/intake/queue')
      .then((data) => {
        if (!active) return;
        const list = data.sessions ?? [];
        setSessions(list);
        if (list.length > 0) setSelectedSessionId(list[0]!.id);
      })
      .catch((err) => {
        if (!active) return;
        setSessions([]);
        setSessionsError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  async function onLookupSubmit(event: FormEvent) {
    event.preventDefault();
    const ssn = lookupSsn.trim();
    const currentYear = Number(taxYear);
    setLookupError(null);
    setLookupResult(null);
    setPriorError(null);
    setPriorSummary(null);
    setLookupBusy(true);
    try {
      const response = await api.post<LookupResponse>('/api/carryforward/lookup', {
        ssn,
        taxYear: currentYear,
      });
      setLookupResult({
        match: Boolean(response.match),
        searchedYear: currentYear,
        priorSessionId: response.priorSessionId,
      });
    } catch (err) {
      setLookupError(errorMessage(err));
    } finally {
      setLookupSsn('');
      setLookupBusy(false);
    }
  }

  async function onLoadPriorSummary(priorSessionId: string) {
    setPriorError(null);
    setPriorSummary(null);
    setPriorBusy(true);
    try {
      const response = await api.get<{ prior: PriorYearSummary }>(
        `/api/carryforward/prior/${encodeURIComponent(priorSessionId)}`,
      );
      setPriorSummary(response.prior);
    } catch (err) {
      setPriorError(errorMessage(err));
    } finally {
      setPriorBusy(false);
    }
  }

  async function onIndexSubmit(event: FormEvent) {
    event.preventDefault();
    const session = (sessions ?? []).find((item) => item.id === selectedSessionId);
    const ssn = indexSsn.trim();
    setIndexError(null);
    setIndexSavedYear(null);
    if (!session) {
      setIndexError('Choose an intake session first.');
      setIndexSsn('');
      return;
    }
    setIndexBusy(true);
    try {
      await api.put(`/api/carryforward/sessions/${encodeURIComponent(session.id)}/ssn-index`, {
        ssn,
      });
      setIndexSavedYear(session.taxYear + 1);
    } catch (err) {
      setIndexError(errorMessage(err));
    } finally {
      setIndexSsn('');
      setIndexBusy(false);
    }
  }

  const priorName = priorSummary
    ? [priorSummary.firstName, priorSummary.lastName].filter(Boolean).join(' ') || 'Unnamed taxpayer'
    : '';

  return (
    <>
      <Helmet>
        <title>Returning client lookup - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Returning client lookup</h1>
      <p className="muted">
        Check whether a taxpayer visited this site in the prior tax year (tax year N searches N - 1).
        The Social Security number is hashed into a keyed blind index and is never stored or logged.
        Lookups are limited to 20 per staff member per hour. Confirm the taxpayer&apos;s identity
        before relying on prior-year information.
      </p>

      <Card title="Look up a returning client">
        <form onSubmit={onLookupSubmit} noValidate aria-label="Look up a returning client">
          <div className="row">
            <Select
              label="Current tax year"
              name="taxYear"
              options={YEAR_OPTIONS}
              value={taxYear}
              onChange={(event) => setTaxYear(event.target.value)}
            />
            <Input
              label="Taxpayer SSN"
              name="lookupSsn"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              hint="Format 900-70-1234. Real numbers are not accepted yet."
              value={lookupSsn}
              onChange={(event) => setLookupSsn(event.target.value)}
            />
          </div>
          <div style={{ marginTop: '0.75rem' }}>
            <Button type="submit" loading={lookupBusy}>
              Check for prior-year record
            </Button>
          </div>
        </form>

        {lookupError ? (
          <div style={{ marginTop: '1rem' }}>
            <Alert tone="danger" title="Lookup failed">
              {lookupError}
            </Alert>
          </div>
        ) : null}

        {lookupResult && !lookupResult.match ? (
          <div style={{ marginTop: '1rem' }} role="status">
            <Alert tone="info" title="No prior-year match">
              No intake session matched at this site for tax year {lookupResult.searchedYear - 1}.
            </Alert>
          </div>
        ) : null}

        {lookupResult && lookupResult.match && lookupResult.priorSessionId ? (
          <div style={{ marginTop: '1rem' }} role="status">
            <Alert tone="success" title="Prior-year record found">
              <p>
                A matching intake session exists for tax year {lookupResult.searchedYear - 1}.
                Confirm the taxpayer&apos;s identity before viewing prior-year details.
              </p>
              <Button
                type="button"
                variant="secondary"
                loading={priorBusy}
                onClick={() => void onLoadPriorSummary(lookupResult.priorSessionId!)}
              >
                Load prior-year summary
              </Button>
            </Alert>
          </div>
        ) : null}

        {priorError ? (
          <div style={{ marginTop: '1rem' }}>
            <Alert tone="danger" title="Could not load prior-year summary">
              {priorError}
            </Alert>
          </div>
        ) : null}
      </Card>

      {priorSummary ? (
        <Card title="Prior-year summary">
          <p className="muted">
            Confirm the taxpayer&apos;s identity before using these details on the current return.
          </p>
          <table className="ui-table">
            <caption className="visually-hidden">Prior-year intake summary</caption>
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Tax year</th>
                <td>{priorSummary.taxYear}</td>
              </tr>
              <tr>
                <th scope="row">Taxpayer name</th>
                <td>{priorName}</td>
              </tr>
              <tr>
                <th scope="row">Filing status</th>
                <td>
                  {FILING_STATUS_LABELS[priorSummary.filingStatus ?? ''] ??
                    priorSummary.filingStatus ??
                    'Not recorded'}
                </td>
              </tr>
              <tr>
                <th scope="row">Dependents</th>
                <td>{priorSummary.dependents ?? 'Not recorded'}</td>
              </tr>
              <tr>
                <th scope="row">Wages</th>
                <td>{priorSummary.income ? formatCurrency(priorSummary.income.wages) : 'Not recorded'}</td>
              </tr>
              <tr>
                <th scope="row">Interest</th>
                <td>{priorSummary.income ? formatCurrency(priorSummary.income.interest) : 'Not recorded'}</td>
              </tr>
              <tr>
                <th scope="row">Other income</th>
                <td>{priorSummary.income ? formatCurrency(priorSummary.income.otherIncome) : 'Not recorded'}</td>
              </tr>
            </tbody>
          </table>
        </Card>
      ) : null}

      <Card title="Index an intake session for next year">
        {sessions === null ? (
          <Spinner label="Loading intake sessions" />
        ) : sessionsError ? (
          <Alert tone="warning" title="Intake sessions could not be loaded">
            {sessionsError}
          </Alert>
        ) : sessions.length === 0 ? (
          <p>No intake sessions are available to index.</p>
        ) : (
          <form onSubmit={onIndexSubmit} noValidate aria-label="Index an intake session for next year">
            <div className="row">
              <Select
                label="Intake session"
                name="sessionId"
                options={sessions.map((item) => ({
                  value: item.id,
                  label: `${intakeDisplayName(item)} (tax year ${item.taxYear})`,
                }))}
                value={selectedSessionId}
                onChange={(event) => setSelectedSessionId(event.target.value)}
              />
              <Input
                label="Taxpayer SSN for this intake"
                name="indexSsn"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                hint="Format 900-70-1234. Real numbers are not accepted yet."
                value={indexSsn}
                onChange={(event) => setIndexSsn(event.target.value)}
              />
            </div>
            <div style={{ marginTop: '0.75rem' }}>
              <Button type="submit" variant="secondary" loading={indexBusy}>
                Save blind index
              </Button>
            </div>
          </form>
        )}

        {indexError ? (
          <div style={{ marginTop: '1rem' }}>
            <Alert tone="danger" title="Could not save blind index">
              {indexError}
            </Alert>
          </div>
        ) : null}

        {indexSavedYear !== null ? (
          <div style={{ marginTop: '1rem' }} role="status">
            <Alert tone="success" title="Blind index saved">
              This intake session can now be matched in tax year {indexSavedYear}. The Social
              Security number was not stored.
            </Alert>
          </div>
        ) : null}
      </Card>
    </>
  );
}
