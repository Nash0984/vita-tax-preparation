import { Link } from '../lib/router';
import RejectNoticePanel from '../components/RejectNoticePanel';
import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  Alert,
  Badge,
  Button,
  Card,
  Modal,
  Spinner,
  Textarea,
  useToast,
} from '../components/ui-lite';
import { api, ApiError, errorMessage } from '../lib/api';
import { useAuth, hasRole, type AuthUser } from '../lib/auth';
import {
  toArray,
  type TaxReturn,
  type ReturnsListResponse,
  type CorrectResponse,
} from '../lib/types';
import { statusMeta } from '../lib/returnStatus';
import { formatCents, formatDate } from '../lib/format';
import { containsPersonalDetails, PERSONAL_DETAILS_MESSAGE } from '@shared/privacy';
import { QUEUE_FILTERS, countByFilter, matchesFilter } from '../lib/queueFilters';
import MefStatusBanner, { type MefStatusView } from '../components/MefStatusBanner';

/**
 * Preparer / Reviewer queue.
 *
 * Actions call the e-file endpoints. Separation of Duties (SoD) is enforced by
 * the server; if the server rejects an action because the same person prepared
 * and is trying to review/transmit, we surface that clearly (usually a 403 with
 * a specific code).
 */

/**
 * Roles for each queue action, matching the server guards:
 * POST /api/signature as preparer and POST /api/efile/:id/correct allow
 * preparers, Site Coordinators and admins; POST /api/efile/:id/submit and
 * /retry allow Quality Reviewers, Site Coordinators and admins.
 */
const PREPARER_ACTION_ROLES = [
  'vita_preparer',
  'vita_site_coordinator',
  'admin',
];
const TRANSMIT_ACTION_ROLES = [
  'vita_quality_reviewer',
  'vita_site_coordinator',
  'admin',
];

/**
 * Which queue buttons a user sees for a return in a given status. Each one
 * matches the server rule for the endpoint the button calls:
 * - canSign: preparer signature (POST /api/signature) on a reviewed return.
 * - canSubmit: transmit (POST /api/efile/:id/submit) a reviewed or signed return.
 * - canRetry: resubmit (POST /api/efile/:id/retry) a rejected return.
 * - canCorrect: correction (POST /api/efile/:id/correct), which
 *   mefTransmission.service.ts allows only on rejected or accepted returns.
 */
export function canSign(user: AuthUser | null, status: string): boolean {
  return hasRole(user, PREPARER_ACTION_ROLES) && status === 'reviewed';
}

export function canSubmit(user: AuthUser | null, status: string): boolean {
  return (
    hasRole(user, TRANSMIT_ACTION_ROLES) &&
    (status === 'signed' || status === 'reviewed')
  );
}

export function canRetry(user: AuthUser | null, status: string): boolean {
  return hasRole(user, TRANSMIT_ACTION_ROLES) && status === 'rejected';
}

export function canCorrect(user: AuthUser | null, status: string): boolean {
  return (
    hasRole(user, PREPARER_ACTION_ROLES) &&
    (status === 'rejected' || status === 'accepted')
  );
}

/** The server marks separation-of-duties refusals with code SOD_VIOLATION. */
function isSodError(err: unknown): boolean {
  return err instanceof ApiError && err.code.toUpperCase() === 'SOD_VIOLATION';
}

/** A failed action's message; it stays until the next action starts. */
function ActionError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert tone="danger" title="That action did not work">
      {message}
    </Alert>
  );
}

export default function ReviewQueue() {
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const [returns, setReturns] = useState<TaxReturn[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filterId, setFilterId] = useState('all');
  const [mef, setMef] = useState<MefStatusView | null>(null);
  const [mefError, setMefError] = useState<string | null>(null);

  // Correction modal state.
  const [correcting, setCorrecting] = useState<TaxReturn | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionError, setCorrectionError] = useState<string>();
  // Errors stay on the page until the next action; a toast would vanish
  // after 6 seconds (WCAG 2.2.1).
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);

  const allowed = hasRole(user, [
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get<ReturnsListResponse>('/api/returns');
      setReturns(toArray<TaxReturn>(data, 'returns'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function loadMef() {
    setMefError(null);
    try {
      setMef(await api.get<MefStatusView>('/api/vita/mef-status'));
    } catch (err) {
      setMef(null);
      setMefError(errorMessage(err));
    }
  }

  useEffect(() => {
    if (allowed) {
      void load();
      void loadMef();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  async function runAction(
    ret: TaxReturn,
    action: () => Promise<unknown>,
    successMsg: string,
  ) {
    setBusyId(String(ret.id));
    setActionError(null);
    setActionNote(null);
    try {
      await action();
      toast.success(successMsg);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'IRS_TRANSMISSION_OFF') {
        setActionNote(err.message);
        return;
      }
      setActionError(
        isSodError(err)
          ? 'Separation of duties: you cannot review or transmit a return you prepared. Ask another volunteer.'
          : errorMessage(err),
      );
    } finally {
      setBusyId(null);
    }
  }

  function submit(ret: TaxReturn) {
    void runAction(
      ret,
      () => api.post(`/api/efile/${ret.id}/submit`),
      'Return queued for e-file. IRS transmission may be off in this build.',
    );
  }

  function retry(ret: TaxReturn) {
    void runAction(
      ret,
      () => api.post(`/api/efile/${ret.id}/retry`),
      'Return queued again for e-file. IRS transmission may be off in this build.',
    );
  }

  function signAsPreparer(ret: TaxReturn) {
    void runAction(
      ret,
      () =>
        // Server computes the document hash from the stored return; the client
        // never sends document content.
        api.post('/api/signature', {
          returnId: ret.id,
          signerRole: 'preparer',
          signatureMethod: 'typed_name',
          typedName: user?.displayName || user?.username || 'Preparer',
        }),
      'You signed the return as the preparer.',
    );
  }

  async function submitCorrection() {
    if (!correcting) return;
    if (!correctionNote.trim()) {
      setCorrectionError('Describe the fix before you send the correction.');
      return;
    }
    if (containsPersonalDetails(correctionNote)) {
      setCorrectionError(PERSONAL_DETAILS_MESSAGE);
      return;
    }
    setCorrectionError(undefined);
    const ret = correcting;
    setCorrecting(null);
    await runAction(
      ret,
      async () => {
        const res = await api.post<CorrectResponse>(
          `/api/efile/${ret.id}/correct`,
          { reason: correctionNote.trim() },
        );
        return res;
      },
      'Correction started. An amended return was created.',
    );
    setCorrectionNote('');
  }

  if (authLoading) return <Spinner label="Checking your access" />;

  const activeFilter = QUEUE_FILTERS.find((f) => f.id === filterId) ?? QUEUE_FILTERS[0]!;
  const visible = (returns ?? []).filter((r) => matchesFilter(r.status, activeFilter));
  const counts = countByFilter(returns ?? []);

  const pageHeading = <h1 className="page-title">Quality review and e-file</h1>;

  if (!allowed) {
    return (
      <>
        <Helmet>
          <title>Quality review and e-file - VITA Tax Filing</title>
        </Helmet>
        {pageHeading}
        <Alert tone="warning" title="You do not have access to this page">
          Quality review and e-file is open to authorized VITA staff. If you
          think this is a mistake, ask your VITA Site Coordinator.
        </Alert>
      </>
    );
  }

  return (
    <>
      <Helmet>
        <title>Quality review and e-file - VITA Tax Filing</title>
      </Helmet>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        {pageHeading}
        <Button
          variant="secondary"
          onClick={() => void load()}
          disabled={loading}
        >
          Refresh
        </Button>
      </div>
      <p className="muted">
        Do the quality review, sign as preparer, and queue each return for
        e-file. You cannot review or queue a return you prepared yourself.
      </p>

      {mef ? <MefStatusBanner status={mef} /> : null}
      {mefError ? (
        <Alert tone="warning" title="We could not check the IRS status">
          {mefError} Do not assume returns can be sent.{' '}
          <Button variant="secondary" onClick={() => void loadMef()}>
            Check again
          </Button>
        </Alert>
      ) : null}

      <RejectNoticePanel />
      <ActionError message={actionError} />
      {actionNote ? (
        <Alert tone="info" title="Nothing was sent">
          {actionNote}
        </Alert>
      ) : null}

      {loading ? <Spinner label="Loading the queue" /> : null}

      {!loading && error ? (
        <Alert tone="danger" title="We could not load the queue">
          {error}
        </Alert>
      ) : null}

      {!loading && !error && returns && returns.length > 0 ? (
        <fieldset style={{ border: 0, padding: 0, margin: '1rem 0' }}>
          <legend>Show returns</legend>
          <div className="row" role="group" aria-label="Filter returns by status">
            {QUEUE_FILTERS.map((f) => (
              <Button
                key={f.id}
                variant={filterId === f.id ? 'primary' : 'secondary'}
                aria-pressed={filterId === f.id}
                onClick={() => setFilterId(f.id)}
              >
                {f.label} ({counts[f.id]})
              </Button>
            ))}
          </div>
          <p className="muted" aria-live="polite">
            Showing {visible.length} of {returns.length}.
          </p>
        </fieldset>
      ) : null}

      {!loading && !error && returns && returns.length > 0 && visible.length === 0 ? (
        <Card title="No returns in this view">
          <p>No returns match this filter. Choose another one to see the rest.</p>
        </Card>
      ) : null}

      {!loading && !error && returns && returns.length === 0 ? (
        <Card title="Nothing in the queue">
          <p>There are no returns to review right now.</p>
        </Card>
      ) : null}

      {!loading && !error && returns
        ? visible.map((ret) => {
            const meta = statusMeta(ret.status || '');
            const busy = busyId === String(ret.id);
            const status = ret.status || '';
            return (
              <Card
                key={String(ret.id)}
                title={
                  <span
                    className="row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <span>
                      Return #{String(ret.id)}
                      {ret.taxpayerName ? ` — ${ret.taxpayerName}` : ''}
                    </span>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </span>
                }
              >
                <dl className="row" style={{ gap: '2rem' }}>
                  <div>
                    <dt className="muted">Tax year</dt>
                    <dd style={{ margin: 0 }}>{ret.taxYear ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="muted">Refund</dt>
                    <dd style={{ margin: 0 }}>
                      {formatCents(ret.refundAmount)}
                    </dd>
                  </div>
                  <div>
                    <dt className="muted">Updated</dt>
                    <dd style={{ margin: 0 }}>
                      {formatDate(ret.updatedAt || ret.createdAt)}
                    </dd>
                  </div>
                </dl>

                {status === 'rejected' &&
                (ret.rejectReason ?? ret.rejectionReason) ? (
                  <Alert tone="danger" title="IRS rejection">
                    {(ret.rejectCode ?? ret.rejectionCode)
                      ? `${ret.rejectCode ?? ret.rejectionCode}: `
                      : ''}
                    {ret.rejectReason ?? ret.rejectionReason}
                  </Alert>
                ) : null}

                <div className="row" style={{ marginTop: '1rem' }}>
                  <Link to={`/review/${String(ret.id)}`}>
                    Review return<span className="visually-hidden"> {String(ret.id)}</span>
                  </Link>
                  <Link to={`/form8879/${String(ret.id)}`}>
                    Form 8879<span className="visually-hidden"> for return {String(ret.id)}</span>
                  </Link>
                  {canSign(user, status) && (
                    <Button
                      variant="secondary"
                      onClick={() => signAsPreparer(ret)}
                      loading={busy}
                    >
                      Sign as preparer
                    </Button>
                  )}
                  {canSubmit(user, status) && (
                    <Button onClick={() => submit(ret)} loading={busy}>
                      Queue for e-file
                    </Button>
                  )}
                  {canRetry(user, status) && (
                    <Button onClick={() => retry(ret)} loading={busy}>
                      Queue again
                    </Button>
                  )}
                  {canCorrect(user, status) && (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        setCorrecting(ret);
                        setCorrectionNote('');
                        setCorrectionError(undefined);
                      }}
                    >
                      Send a correction
                    </Button>
                  )}
                </div>
              </Card>
            );
          })
        : null}

      <Modal
        open={correcting !== null}
        title="Send a correction"
        onClose={() => setCorrecting(null)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setCorrecting(null)}>
              Cancel
            </Button>
            <Button onClick={() => void submitCorrection()}>
              Send correction
            </Button>
          </>
        }
      >
        <p className="muted">
          Describe the fix. This makes a corrected copy of the return. It needs
          review, signatures and e-file again.
        </p>
        <Textarea
          label="Correction note"
          required
          error={correctionError}
          value={correctionNote}
          onChange={(e) => setCorrectionNote(e.target.value)}
        />
      </Modal>
    </>
  );
}
