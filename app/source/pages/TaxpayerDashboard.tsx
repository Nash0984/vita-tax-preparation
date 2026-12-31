import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Badge, Card, Alert, Spinner, Button } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import {
  toArray,
  type IntakeSession,
  type TaxReturn,
  type ReturnsListResponse,
  type EfileStatus,
} from '../lib/types';
import { statusMeta, explainRejection } from '../lib/returnStatus';
import { formatCents, formatCurrency, formatDate, maskSsn } from '../lib/format';
import { Link } from '../lib/router';
import BenefitsCrossEnrollmentCard from '../components/BenefitsCrossEnrollmentCard';
import { useI18n } from '../lib/i18n';

interface NotificationItem {
  id: string;
  templateKey: string;
  channel: string;
  locale: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

function StatusBadge({ status }: { status?: string }) {
  const meta = statusMeta(status || '');
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

const JOURNEY_STEPS = [
  ['intake', 'Taxpayer intake', 'Your household and income information is collected.'],
  ['documents', 'Documents', 'W-2s and other supporting documents are collected and checked.'],
  ['federal', 'Federal preparation', 'The federal return is prepared by a VITA volunteer.'],
  ['state', 'State preparation', 'The state return is prepared when applicable.'],
  ['local', 'Local preparation', 'Local tax forms are prepared when applicable.'],
  ['calculations', 'Calculations', 'Credits, deductions, and totals are calculated.'],
  ['consent', 'Consent', 'You review what will be filed and give consent.'],
  ['signatures', 'Signatures', 'Required taxpayer and preparer signatures are captured.'],
  ['quality-review', 'Independent quality review', 'A second trained volunteer checks the return.'],
  ['transmission', 'Transmission', 'The signed return is sent through the e-file service.'],
  ['acknowledgements', 'Acknowledgements', 'The e-file service and tax agencies return a response.'],
  ['correction', 'Rejection correction', 'If rejected, a volunteer reviews the rejection and corrects the return.'],
  ['retransmission', 'Retransmission', 'A corrected return can be sent again when permitted.'],
] as const;

type JourneyState =
  | 'done' | 'current' | 'upcoming' | 'needs-attention' | 'not-applicable' | 'unknown';

function journeyState(status: string | undefined, index: number, reported: boolean): JourneyState {
  // The e-file status endpoint only reports filing/transmission facts. It is
  // not evidence that intake, documents, preparation, signatures, or review
  // happened, so those stages remain explicitly unknown.
  if (index < 9) return 'unknown';
  if (!reported) return 'unknown';
  if (status !== 'rejected' && index >= 11) return 'not-applicable';
  const current = status === 'rejected'
    ? 11
    : status === 'accepted'
      ? JOURNEY_STEPS.length
      : status === 'transmitted'
        ? 10
        : status === 'signed'
          ? 9
          : status === 'reviewed'
            ? 6
            : 8;
  if (status === 'rejected' && index === 11) return 'needs-attention';
  if (index < current) return 'done';
  if (index === current) return 'current';
  return 'upcoming';
}

function ReturnTimeline({ status, reported }: { status?: string; reported: boolean }) {
  return (
    <div>
      <p className="ui-hint" style={{ marginTop: 0 }}>
        This overview combines your return status with the steps VITA completes.
        Preparation details are not available from the return service.
      </p>
      <ol className="ui-timeline" aria-label="Tax preparation and e-file journey">
      {JOURNEY_STEPS.map(([key, label, description], index) => {
        const state = journeyState(status, index, reported);
        return (
        <li
          className="ui-timeline-step"
          data-state={state}
          data-testid={`journey-step-${key}`}
          key={key}
        >
          <span className="ui-timeline-marker" aria-hidden="true">
            {state === 'done' ? '✓' : state === 'needs-attention' ? '!' : ''}
          </span>
          <div>
            <div className="ui-timeline-label">
              {label}
              {state === 'current' ? (
                <span className="muted"> — in progress</span>
              ) : null}
              {state === 'needs-attention' ? (
                <span className="muted"> — needs a fix</span>
              ) : null}
              {state === 'not-applicable' ? (
                <span className="muted"> — not needed unless rejected</span>
              ) : null}
              {state === 'unknown' ? (
                <span className="muted"> — not yet reported</span>
              ) : null}
            </div>
            <div className="ui-timeline-desc">
              {description}
              {state === 'unknown'
                ? ' The available return status does not report this step.'
                : ''}
            </div>
          </div>
        </li>
        );
      })}
      </ol>
      <p className="ui-hint" data-testid="status-journey-availability">
        IRS/MeF transmission and acknowledgement details appear only when the
        e-file service reports them. This page does not invent a status when
        that service is unavailable.
      </p>
    </div>
  );
}

function ReturnCard({
  ret,
  efile,
  isDiy,
  downloading,
  downloadError,
  onDownload,
}: {
  ret: TaxReturn;
  efile: { status?: EfileStatus; loading: boolean; error?: string };
  isDiy?: boolean;
  downloading: boolean;
  downloadError?: string;
  onDownload: (ret: TaxReturn) => void;
}) {
  const meta = statusMeta(ret.status || '');
  const last4 = ret.ssnLast4 || (ret.ssn ? maskSsn(ret.ssn) : '');
  const refund = ret.refundAmount;
  const owed = ret.amountOwed;
  const intakeSessionId = ret.intakeSessionId ? String(ret.intakeSessionId) : undefined;

  return (
    <Card
      title={
        <span className="row" style={{ justifyContent: 'space-between' }}>
          <span>
            {ret.taxYear ? `${ret.taxYear} tax return` : 'Tax return'}
            {ret.taxpayerName ? ` — ${ret.taxpayerName}` : ''}
          </span>
          <StatusBadge status={ret.status} />
        </span>
      }
    >
      <p className="muted">{meta.plain}</p>

      <dl className="row" style={{ gap: '2rem' }}>
        {last4 ? (
          <div>
            <dt className="muted">Taxpayer SSN</dt>
            <dd style={{ margin: 0 }}>{last4}</dd>
          </div>
        ) : null}
        {refund !== undefined && refund !== null && refund !== '' ? (
          <div>
            <dt className="muted">Expected refund</dt>
            <dd style={{ margin: 0 }}>{formatCents(refund)}</dd>
          </div>
        ) : null}
        {owed !== undefined && owed !== null && owed !== '' ? (
          <div>
            <dt className="muted">Amount owed</dt>
            <dd style={{ margin: 0 }}>{formatCurrency(owed)}</dd>
          </div>
        ) : null}
        <div>
          <dt className="muted">Last updated</dt>
          <dd style={{ margin: 0 }}>
            {formatDate(ret.updatedAt || ret.createdAt)}
          </dd>
        </div>
      </dl>

      <h3 className="section-title">Where your return is</h3>
       <ReturnTimeline
         status={efile.status?.status ?? ret.status}
         reported={(!efile.loading && !efile.error && Boolean(efile.status)) || Boolean(ret.status)}
       />
       {efile.loading ? <Spinner label="Loading e-file status" /> : null}
       {efile.error && !['prepared', 'reviewed', 'signed'].includes(ret.status ?? '') ? (
         <Alert tone="warning" title="E-file status unavailable">
           {efile.error}. We cannot confirm transmission or acknowledgement
           details until this service responds.
         </Alert>
       ) : null}

      {ret.status === 'rejected' ? (
        <RejectionNotice
          reason={ret.rejectReason ?? ret.rejectionReason}
          code={ret.rejectCode ?? ret.rejectionCode}
        />
      ) : null}

      {isDiy && intakeSessionId && (ret.status === 'prepared' || ret.status === 'draft') ? (
        <div style={{ marginTop: '1rem' }}>
          <Link to={`/diy/${intakeSessionId}`} className="ui-btn ui-btn-primary">
            Open DIY return
          </Link>
        </div>
      ) : null}

      {ret.status === 'reviewed' ? (
        <div style={{ marginTop: '1rem' }}>
          <Link to={`/consent/${ret.id}`} className="ui-btn ui-btn-primary">
            {ret.signerRole === 'spouse' ? 'Review and sign the joint return' : 'Review and sign your return'}
          </Link>
        </div>
      ) : null}

      {ret.taxYear === 2026 && ret.status === 'prepared' ? (
        <div style={{ marginTop: '1rem' }}>
          <p>The 2026 forms have questions that only you can answer. Your volunteer cannot answer them for you.</p>
          <Link to={`/client-questions/${ret.id}`} className="ui-btn ui-btn-primary">
            Answer your 2026 questions
          </Link>
        </div>
      ) : null}

      <div className="row" style={{ marginTop: '1rem' }}>
      {ret.status !== 'prepared' ? (
          <Link to={`/form8879/${ret.id}`}>Form 8879 e-file signature</Link>
        ) : null}  
        <Link to="/intake">Update intake information</Link>
        <Link to="/documents">View or add documents</Link>

      </div>

      {intakeSessionId ? (
        <BenefitsCrossEnrollmentCard
          intakeSessionId={intakeSessionId}
          returnId={String(ret.id)}
          returnStatus={ret.status}
        />
      ) : null}

      <div style={{ marginTop: '1rem' }}>
        <Button
          variant="secondary"
          onClick={() => onDownload(ret)}
          loading={downloading}
        >
          Download printable copy
        </Button>
        <p className="ui-hint" style={{ margin: '0.5rem 0 0' }}>
          Includes your federal return and any state return that was
          prepared.
        </p>
        {downloadError ? (
          <div style={{ marginTop: '0.75rem' }}>
            <Alert
              tone="danger"
              title="We could not create your printable copy"
            >
              {downloadError}
            </Alert>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function RejectionNotice({ reason, code }: { reason?: string; code?: string }) {
  const { explanation, next } = explainRejection(reason, code);
  return (
    <div style={{ marginTop: '1rem' }}>
      <Alert tone="danger" title="The IRS could not accept your return yet">
        <p style={{ marginTop: 0 }}>
          <strong>What happened:</strong> {explanation}
        </p>
        <p style={{ marginBottom: 0 }}>
          <strong>What happens next:</strong> {next}
        </p>
      </Alert>
    </div>
  );
}

// An intake the taxpayer sent that no volunteer has turned into a return yet.
function WaitingIntakeCard({ intake }: { intake: IntakeSession }) {
  const isDiy = intake.filingMode === 'diy';
  return (
    <Card
      title={
        <span className="row" style={{ justifyContent: 'space-between' }}>
          <span>
            {intake.taxYear ? `${intake.taxYear} tax return` : 'Tax return'}
          </span>
          <Badge tone="info">
            {isDiy ? 'DIY self-filing' : 'Waiting for a volunteer'}
          </Badge>
        </span>
      }
    >
      {isDiy ? (
        <>
          <p>
            You chose to prepare this return yourself. Open your return to enter
            your forms and sign with a Self-Select PIN.
          </p>
          <div style={{ marginBottom: '0.75rem' }}>
            <Link to={`/diy/${intake.id}`} className="ui-btn ui-btn-primary">
              Continue DIY return
            </Link>
          </div>
        </>
      ) : (
        <p>
          We have your information. A VITA volunteer will look at it and start
          your return. You do not need to do anything right now.
        </p>
      )}
      <p className="muted">Sent {formatDate(intake.createdAt)}</p>
      <BenefitsCrossEnrollmentCard intakeSessionId={String(intake.id)} />
    </Card>
  );
}

export default function TaxpayerDashboard() {
  const { locale, t } = useI18n();
  const [returns, setReturns] = useState<TaxReturn[] | null>(null);
  const [intakes, setIntakes] = useState<IntakeSession[]>([]);
  const [diyIntakeIds, setDiyIntakeIds] = useState<Set<string>>(new Set());
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState<string | number | null>(
    null,
  );
  const [downloadError, setDownloadError] = useState<{
    id: string | number;
    message: string;
  } | null>(null);
  const [efileStatuses, setEfileStatuses] = useState<
    Record<string, { status?: EfileStatus; loading: boolean; error?: string }>
  >({});

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [data, intakeData, notifData] = await Promise.all([
          api.get<ReturnsListResponse>('/api/returns'),
          api.get<unknown>('/api/intake'),
          api
            .get<{ notifications?: NotificationItem[] }>(
              `/api/notifications?locale=${locale}`,
            )
            .catch(() => ({ notifications: [] as NotificationItem[] })),
        ]);
        if (active) {
          const next = toArray<TaxReturn>(data, 'returns');
          const startedIntakeIds = new Set(
            next
              .map((ret) => ret.intakeSessionId)
              .filter((id) => id !== undefined && id !== null)
              .map(String),
          );
          const allIntakes = toArray<IntakeSession>(intakeData, 'sessions');
          setDiyIntakeIds(
            new Set(
              allIntakes
                .filter((intake) => intake.filingMode === 'diy')
                .map((intake) => String(intake.id)),
            ),
          );
          setNotifications(
            Array.isArray(notifData?.notifications)
              ? notifData.notifications
              : [],
          );
          setIntakes(
            allIntakes.filter(
              (intake) => !startedIntakeIds.has(String(intake.id)),
            ),
          );
          setReturns(next);
          setEfileStatuses(
            Object.fromEntries(
              next.map((ret) => [String(ret.id), { loading: true }]),
            ),
          );
          await Promise.all(
            next.map(async (ret) => {
              try {
                const status = await api.get<EfileStatus>(
                  `/api/efile/${encodeURIComponent(String(ret.id))}/status`,
                );
                if (active) {
                  setEfileStatuses((current) => ({
                    ...current,
                    [String(ret.id)]: { status, loading: false },
                  }));
                }
              } catch (statusError) {
                if (active) {
                  setEfileStatuses((current) => ({
                    ...current,
                    [String(ret.id)]: {
                      loading: false,
                      error: errorMessage(statusError),
                    },
                  }));
                }
              }
            }),
          );
        }
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [locale]);

  async function markNotificationRead(id: string) {
    try {
      await api.post(`/api/notifications/${encodeURIComponent(id)}/read`, {});
      setNotifications((current) =>
        current.map((item) =>
          item.id === id ? { ...item, readAt: new Date().toISOString() } : item,
        ),
      );
    } catch {
      // Leave unread if the request fails.
    }
  }

  async function downloadReturn(ret: TaxReturn) {
    const id = ret.id;
    setDownloadingId(id);
    setDownloadError(null);
    try {
      const blob = await api.download(
        `/api/returns/${encodeURIComponent(String(id))}/pdf`,
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tax-return-${ret.taxYear || 'copy'}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setDownloadError({ id, message: errorMessage(err) });
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <>
      <Helmet>
        <title>{t('dashboardTitle')} - {t('brandTitle')}</title>
      </Helmet>
      <h1 className="page-title">{t('dashboardTitle')}</h1>
      <p className="muted">
        {t('dashboardSubtitle')}
      </p>

      {loading ? <Spinner label={t('dashboardLoading')} /> : null}

      {!loading && error ? (
        <Alert tone="danger" title={t('dashboardLoadError')}>
          {error}
        </Alert>
      ) : null}

      {!loading && !error && notifications.length > 0 ? (
        <Card title={t('notificationsTitle')}>
          <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.75rem' }}>
            {notifications.map((item) => (
              <li key={item.id}>
                <div className="row" style={{ gap: '0.5rem', alignItems: 'center' }}>
                  <strong>{item.title}</strong>
                  <Badge tone={item.readAt ? 'neutral' : 'info'}>
                    {item.readAt ? t('notificationsRead') : 'New'}
                  </Badge>
                </div>
                <p style={{ margin: '0.25rem 0' }}>{item.body}</p>
                {!item.readAt ? (
                  <Button
                    variant="secondary"
                    onClick={() => markNotificationRead(item.id)}
                  >
                    {t('notificationsMarkRead')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {!loading && !error
        ? intakes.map((intake) => (
            <WaitingIntakeCard key={String(intake.id)} intake={intake} />
          ))
        : null}

      {!loading && !error && returns && returns.length === 0 &&
      intakes.length === 0 ? (
        <Card title={t('dashboardNoReturns')}>
          <p>{t('dashboardNoReturnsBody')}</p>
          <Link to="/intake">
            <Button>{t('dashboardStartNew')}</Button>
          </Link>
        </Card>
      ) : null}

      {!loading && !error && returns
        ? returns.map((ret) => (
            <ReturnCard
              key={String(ret.id)}
              ret={ret}
              isDiy={
                ret.intakeSessionId
                  ? diyIntakeIds.has(String(ret.intakeSessionId))
                  : false
              }
              efile={efileStatuses[String(ret.id)] ?? { loading: true }}
              downloading={downloadingId === ret.id}
              downloadError={
                downloadError?.id === ret.id ? downloadError.message : undefined
              }
              onDownload={downloadReturn}
            />
          ))
        : null}
    </>
  );
}
