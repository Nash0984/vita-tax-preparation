import { Alert } from './ui-lite';

export interface MefStatusView {
  status: 'online' | 'degraded' | 'offline';
  resiliencyActive: boolean;
  lastCheckedAt: string;
  retryAfter: string | null;
  queuedCount: number;
  consecutiveFailures: number;
  irsTransmissionConfigured: boolean;
}

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

/** Says what the last IRS availability check found, and whether this build can send at all. */
export default function MefStatusBanner({ status }: { status: MefStatusView }) {
  return (
    <>
      {status.irsTransmissionConfigured ? (
        <Alert tone="warning" title="An IRS filing address is configured">
          <p>
            This build is for practice data only. Do not enter a real taxpayer&apos;s information. Ask the site
            coordinator why an IRS address is set.
          </p>
        </Alert>
      ) : (
        <Alert tone="info" title="IRS transmission is off">
          <p>
            Returns cannot be sent to the IRS from this build. A status of &quot;accepted&quot; or
            &quot;transmitted&quot; below comes from practice data or a recorded acknowledgement, not from a live
            filing.
          </p>
        </Alert>
      )}
      {status.status === 'online' && new Date(status.lastCheckedAt).getTime() <= 0 ? (
        <p className="muted">The IRS e-file system has not been checked yet.</p>
      ) : status.status === 'online' ? (
        <p className="muted">IRS e-file system: no problem found at the last check ({when(status.lastCheckedAt)}).</p>
      ) : (
        <Alert tone="warning" title={status.status === 'offline' ? 'IRS e-file system looks unavailable' : 'IRS e-file system is slow or failing'}>
          <p>
            {status.consecutiveFailures} checks in a row failed. Last check: {when(status.lastCheckedAt)}.
            {status.retryAfter ? ` Next try after ${when(status.retryAfter)}.` : ''}
            {status.queuedCount > 0 ? ` ${status.queuedCount} return${status.queuedCount === 1 ? ' is' : 's are'} waiting.` : ''}
          </p>
          {status.resiliencyActive ? <p>Returns stay queued and are retried. Taxpayers do not need to sign again.</p> : null}
        </Alert>
      )}
    </>
  );
}
