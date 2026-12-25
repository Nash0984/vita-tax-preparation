import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Button, Card, Select, Spinner, useToast } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { Link } from '../lib/router';

interface IntakeRow {
  id: string;
  primaryFirstName: string | null;
  primaryLastName: string | null;
  taxYear: number;
  state: string | null;
  assignedVolunteerId: string | null;
  returnId: string | null;
}

interface Volunteer {
  id: string;
  username: string;
  qualified: boolean;
}

/** Site coordinators give each intake to a preparer with a current certification. */
export default function AssignIntakes() {
  const toast = useToast();
  const [rows, setRows] = useState<IntakeRow[] | null>(null);
  const [volunteers, setVolunteers] = useState<Volunteer[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get<{ sessions: IntakeRow[] }>('/api/intake/queue'),
      api.get<{ volunteers: Volunteer[] }>('/api/intake/volunteers'),
    ])
      .then(([queue, list]) => {
        if (!active) return;
        setRows(queue.sessions);
        setVolunteers(list.volunteers);
      })
      .catch((e) => active && setError(errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);

  async function assign(row: IntakeRow, volunteerUserId: string | null) {
    setBusy(row.id);
    setActionError(null);
    try {
      await api.post(`/api/intake/${row.id}/assign`, { volunteerUserId });
      setRows((current) => current?.map((r) => (r.id === row.id ? { ...r, assignedVolunteerId: volunteerUserId } : r)) ?? null);
      setChoice((current) => ({ ...current, [row.id]: '' }));
      toast.success(volunteerUserId ? 'The intake was assigned.' : 'The intake was taken back.');
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  if (error) {
    return (
      <Alert tone="danger" title="We could not load the intakes">
        {error}
      </Alert>
    );
  }
  if (!rows) return <Spinner label="Loading intakes" />;

  const nameOf = (id: string | null) => volunteers.find((v) => v.id === id)?.username ?? (id ? 'Unknown preparer' : 'Not assigned');
  const options = volunteers.map((v) => ({
    value: v.id,
    label: v.qualified ? v.username : `${v.username} (certification not current)`,
    disabled: !v.qualified,
  }));

  return (
    <>
      <Helmet>
        <title>Assign intakes - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Assign intakes</h1>
      <p className="muted">Give each household to a preparer with a current certification. A preparer sees only the intakes given to them. Once a preparer starts a return, it stays with them.</p>
      {actionError ? (
        <Alert tone="danger" title="That did not work">
          {actionError}
        </Alert>
      ) : null}
      <Card title="Intakes">
        {rows.length === 0 ? (
          <p>There are no intakes.</p>
        ) : (
          <table className="ui-table">
            <caption className="visually-hidden">Intakes and their preparers</caption>
            <thead>
              <tr>
                <th scope="col">Household</th>
                <th scope="col">State</th>
                <th scope="col">Preparer</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const name = [row.primaryFirstName, row.primaryLastName].filter(Boolean).join(' ') || 'Unnamed household';
                return (
                  <tr key={row.id}>
                    <th scope="row">{name}</th>
                    <td>{row.state ?? '—'}</td>
                    <td>{nameOf(row.assignedVolunteerId)}</td>
                    <td>
                      {row.returnId ? (
                        <>
                          Return started. <Link to={`/prepare/${row.id}`}>Open<span className="visually-hidden"> the return for {name}</span></Link>
                        </>
                      ) : (
                        <div className="row">
                          <Select
                            label={`Preparer for ${name}`}
                            placeholder="Choose a preparer"
                            options={options}
                            value={choice[row.id] ?? ''}
                            onChange={(e) => setChoice((current) => ({ ...current, [row.id]: e.target.value }))}
                          />
                          <Button
                            variant="secondary"
                            loading={busy === row.id}
                            disabled={!choice[row.id]}
                            onClick={() => void assign(row, choice[row.id] ?? null)}
                          >
                            Assign<span className="visually-hidden"> {name}</span>
                          </Button>
                          {row.assignedVolunteerId ? (
                            <Button variant="secondary" loading={busy === row.id} onClick={() => void assign(row, null)}>
                              Take back<span className="visually-hidden"> {name}</span>
                            </Button>
                          ) : null}
                        </div>
                      )}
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
