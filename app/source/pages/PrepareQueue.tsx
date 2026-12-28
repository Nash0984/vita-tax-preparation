import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Card, Spinner } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { Link } from '../lib/router';
import { hasRole, useAuth } from '../lib/auth';
import type { IntakeRow } from '../lib/returnForm';

export interface QueueRow extends IntakeRow {
  id: string;
  taxYear: number;
  practice: boolean;
  scenario: string | null;
  returnId: string | null;
  returnStatus: string | null;
}

const STATUS_TEXT: Record<string, string> = {
  draft: 'Return started',
  ready: 'Ready for review',
  queued: 'Queued',
  transmitted: 'Sent',
  accepted: 'Accepted',
  rejected: 'Rejected',
  prepared: 'Ready for review',
  reviewed: 'Reviewed',
  signed: 'Signed',
};

const FILING_STATUS_TEXT: Record<string, string> = {
  single: 'Single',
  married_joint: 'Married filing jointly',
  married_separate: 'Married filing separately',
  head_of_household: 'Head of household',
};

export default function PrepareQueue() {
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  const canAssign = hasRole(user, ['vita_site_coordinator', 'admin']);
  const canReview = hasRole(user, ['vita_quality_reviewer', 'vita_site_coordinator', 'admin']);

  useEffect(() => {
    let active = true;
    api
      .get<{ sessions: QueueRow[] }>('/api/intake/queue')
      .then((data) => active && setRows(data.sessions))
      .catch((e) => active && setError(errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <Alert tone="danger" title="We could not load the intakes">
        {error}
      </Alert>
    );
  }
  if (!rows) return <Spinner label="Loading intakes" />;

  return (
    <>
      <Helmet>
        <title>Prepare returns - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Prepare returns</h1>
      <p className="muted">Each intake is a household waiting for a return. Open one to enter the details, calculate, and attest.</p>
      {canAssign ? (
        <p>
          <Link to="/assign">Assign intakes to preparers</Link>
        </p>
      ) : null}
      <Card title="Intakes">
        {rows.length === 0 ? (
          <p>No intakes are assigned to you.</p>
        ) : (
          <table className="ui-table">
            <caption className="visually-hidden">Intakes waiting for a return</caption>
            <thead>
              <tr>
                <th scope="col">Household</th>
                <th scope="col">Tax year</th>
                <th scope="col">Filing status</th>
                <th scope="col">State</th>
                <th scope="col">Return</th>
                <th scope="col">
                  <span className="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const name = [row.primaryFirstName, row.primaryLastName].filter(Boolean).join(' ') || 'Unnamed household';
                return (
                  <tr key={row.id}>
                    <th scope="row">
                      {name} {row.practice ? <Badge tone="info">Practice</Badge> : null}
                      {row.scenario ? <div className="muted">{row.scenario}</div> : null}
                    </th>
                    <td>{row.taxYear}</td>
                    <td>{FILING_STATUS_TEXT[row.filingStatus ?? ''] ?? row.filingStatus ?? 'Not set'}</td>
                    <td>{row.state ?? '—'}</td>
                    <td>{row.returnStatus ? STATUS_TEXT[row.returnStatus] ?? row.returnStatus : 'Not started'}</td>
                    <td>
                      <Link to={`/prepare/${row.id}`}>
                        {row.returnId ? 'Open' : 'Start'}
                        <span className="visually-hidden"> the return for {name}</span>
                      </Link>
                      {canReview && row.returnId ? (
                        <>
                          {' '}
                          <Link to={`/review/${row.returnId}`}>
                            Review<span className="visually-hidden"> the return for {name}</span>
                          </Link>
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
