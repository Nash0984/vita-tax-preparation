import { useEffect, useMemo, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Card, Select, Spinner } from '../components/ui-lite';
import MefStatusBanner, { type MefStatusView } from '../components/MefStatusBanner';
import { Link } from '../lib/router';
import { api, errorMessage } from '../lib/api';
import { statusMeta } from '../lib/returnStatus';
import { formatCurrency, formatDate } from '../lib/format';
import { toArray, type TaxReturn } from '../lib/types';

const STEPS = [
  { key: 'prepared', label: 'Prepared' },
  { key: 'reviewed', label: 'Ready to queue' },
  { key: 'queued', label: 'Queued' },
  { key: 'transmitted', label: 'Sent, waiting for answer' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'rejected', label: 'Rejected' },
] as const;

export default function EFileDashboard() {
  const [returns, setReturns] = useState<TaxReturn[] | null>(null);
  const [mef, setMef] = useState<MefStatusView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mefError, setMefError] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    let active = true;
    api
      .get<{ returns?: TaxReturn[] }>('/api/returns')
      .then((d) => active && setReturns(toArray<TaxReturn>(d, 'returns')))
      .catch((e) => active && setError(errorMessage(e)));
    api
      .get<MefStatusView>('/api/vita/mef-status')
      .then((s) => active && setMef(s))
      .catch((e) => active && setMefError(errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of returns ?? []) c[String(r.status)] = (c[String(r.status)] ?? 0) + 1;
    return c;
  }, [returns]);

  const shown = (returns ?? []).filter((r) => filter === 'all' || r.status === filter);

  return (
    <>
      <Helmet>
        <title>E-file status - VITA Tax Filing</title>
        <meta name="description" content="The e-file status of each return at this site." />
      </Helmet>
      <h1 className="page-title">E-file status</h1>

      {mef ? <MefStatusBanner status={mef} /> : null}
      {mefError ? (
        <Alert tone="warning" title="IRS system status is unavailable">
          <p>{mefError}</p>
        </Alert>
      ) : null}

      {error ? (
        <Alert tone="danger" title="The returns could not be loaded">
          <p>{error}</p>
        </Alert>
      ) : null}
      {!returns && !error ? <Spinner label="Loading returns" /> : null}

      {returns ? (
        <>
          <Card title="Returns by step">
            <dl className="row" style={{ gap: '2rem' }}>
              {STEPS.map((s) => (
                <div key={s.key}>
                  <dt className="muted">{s.label}</dt>
                  <dd style={{ margin: 0 }}>
                    <strong>{counts[s.key] ?? 0}</strong>
                  </dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card title="Returns">
            <Select
              label="Show"
              options={[{ value: 'all', label: 'All returns' }, ...STEPS.map((s) => ({ value: s.key, label: s.label }))]}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {shown.length === 0 ? (
              <p className="muted">No returns match.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="ui-table">
                  <caption className="visually-hidden">E-file status of each return</caption>
                  <thead>
                    <tr>
                      <th scope="col">Return</th>
                      <th scope="col">Year</th>
                      <th scope="col">Step</th>
                      <th scope="col">Refund</th>
                      <th scope="col">IRS answer</th>
                      <th scope="col">Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const meta = statusMeta(String(r.status ?? ''));
                      return (
                        <tr key={String(r.id)}>
                          <th scope="row">#{String(r.id)}</th>
                          <td>{r.taxYear ?? '—'}</td>
                          <td>
                            <Badge tone={meta.tone}>{meta.label}</Badge>
                          </td>
                          <td>{formatCurrency(r.refundAmount)}</td>
                          <td>
                            {r.status === 'rejected'
                              ? `${r.rejectCode ? `${r.rejectCode}: ` : ''}${r.rejectReason ?? 'Rejected'}`
                              : '—'}
                          </td>
                          <td>{formatDate(r.updatedAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted">
              To queue, retry or correct a return, use <Link to="/quality-review">Quality review and e-file</Link>.
              This page does not prove the IRS accepted a return.
            </p>
          </Card>
        </>
      ) : null}
    </>
  );
}
