import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, useToast } from './ui-lite';
import { api, errorMessage } from '../lib/api';
import { fixSteps } from '../lib/returnStatus';

type Notice =
  | { state: 'not_rejected' }
  | { state: 'due'; dueAt: string }
  | { state: 'overdue'; dueAt: string | null; overdueMinutes: number | null; reason?: string }
  | { state: 'advised' | 'advised_late'; dueAt?: string; advisedAt?: string };

interface RejectedRow {
  id: string;
  rejectCode: string | null;
  rejectReason: string | null;
  rejectedAt: string | null;
  rejectNotice: Notice;
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Pub 5838 chapter 6: the taxpayer is told about a rejection within 24 hours. */
export function describeNotice(notice: Notice, now: Date): { tone: 'warning' | 'danger'; text: string } {
  if (notice.state === 'overdue') {
    const minutes = notice.overdueMinutes;
    if (minutes === null || minutes === undefined) return { tone: 'danger', text: 'Overdue: no due time is on record' };
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    const parts = days > 0 ? [plural(days, 'day'), hours ? plural(hours, 'hour') : ''] : [hours ? plural(hours, 'hour') : '', mins ? plural(mins, 'minute') : ''];
    return { tone: 'danger', text: `Overdue by ${parts.filter(Boolean).join(' ')}` };
  }
  const dueAt = 'dueAt' in notice && notice.dueAt ? new Date(notice.dueAt) : now;
  const left = Math.max(0, Math.ceil((dueAt.getTime() - now.getTime()) / 60_000));
  return { tone: 'warning', text: `Tell the taxpayer within ${left < 60 ? plural(left, 'minute') : plural(Math.floor(left / 60), 'hour')}` };
}

const needsNotice = (row: RejectedRow) => row.rejectNotice.state === 'due' || row.rejectNotice.state === 'overdue';

/** Rejected returns whose taxpayer has not yet been told. Staff record the call here. */
export default function RejectNoticePanel({ now }: { now?: Date }) {
  const toast = useToast();
  const [rows, setRows] = useState<RejectedRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<{ returns: RejectedRow[] }>('/api/efile/rejected')
      .then((data) => active && setRows(Array.isArray(data?.returns) ? data.returns : []))
      .catch((e) => active && setError(errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);

  async function advised(row: RejectedRow) {
    setBusy(row.id);
    setActionError(null);
    try {
      await api.post(`/api/efile/${row.id}/reject-notice-advised`);
      setRows((current) => current?.filter((r) => r.id !== row.id) ?? null);
      toast.success('Recorded that the taxpayer was told.');
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  if (error) {
    return (
      <Alert tone="warning" title="We could not read the rejection notices">
        {error}
      </Alert>
    );
  }
  const open = (rows ?? []).filter(needsNotice).sort((a, b) => Number(b.rejectNotice.state === 'overdue') - Number(a.rejectNotice.state === 'overdue'));
  if (open.length === 0) return null;
  const clock = now ?? new Date();

  return (
    <Card title="Taxpayers to tell about a rejection">
      <p className="muted">Pub 5838 chapter 6: tell the taxpayer within 24 hours of a rejection, then record it here.</p>
      {actionError ? (
        <Alert tone="danger" title="That did not work">
          {actionError}
        </Alert>
      ) : null}
      <ul className="ui-list">
        {open.map((row) => {
          const note = describeNotice(row.rejectNotice, clock);
          return (
            <li key={row.id}>
              <span className="row" style={{ justifyContent: 'space-between' }}>
                <span>
                  Return {row.id}: {[row.rejectCode, row.rejectReason].filter(Boolean).join(' ') || 'rejected'}
                </span>
                <Badge tone={note.tone}>{note.text}</Badge>
              </span>
              <ol className="ui-list" data-testid="fix-steps" aria-label={`Fix steps for return ${row.id}`}>
                {fixSteps(row.rejectReason, row.rejectCode).map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <Button variant="secondary" loading={busy === row.id} onClick={() => void advised(row)}>
                The taxpayer was told<span className="visually-hidden"> about return {row.id}</span>
              </Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
