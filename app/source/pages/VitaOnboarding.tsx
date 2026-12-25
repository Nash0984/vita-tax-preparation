import { useEffect, useMemo, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Badge, Card, Checkbox, Select, Spinner } from '../components/ui-lite';
import { Link } from '../lib/router';
import { api, errorMessage } from '../lib/api';
import { getVitaRoleDisplayName as vitaRoleLabel } from '../lib/vitaRoleLabels';
import {
  GAP_LABELS,
  TRAINING_TRACKS,
  readinessGaps,
  trackById,
  type TrackId,
} from '@shared/trainingTracks';

interface Operations {
  volunteers: Array<{ id: string; username: string; role: string; active: boolean }>;
  certifications: Array<{ volunteerUserId: string; verificationStatus: string; expiresAt: string }>;
  assignments: Array<{ volunteerUserId: string; status: string; effectiveStatus?: string }>;
}

export default function VitaOnboarding() {
  const [trackId, setTrackId] = useState<TrackId>('preparer');
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [ops, setOps] = useState<Operations | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<Operations>('/api/admin/site/operations')
      .then((d) => active && setOps(d))
      .catch((e) => active && setError(errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);

  const track = trackById(trackId)!;
  const finished = track.steps.filter((s) => done[`${trackId}:${s.id}`]).length;
  const now = useMemo(() => new Date(), []);

  return (
    <>
      <Helmet>
        <title>Volunteer onboarding - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Volunteer onboarding</h1>
      <p className="muted">
        A written training track for each role, and a check of which volunteers are ready for duty. The
        checklist below is for your own tracking and is not saved. Certifications and assignments are recorded
        under <Link to="/site-admin">Site administration</Link>.
      </p>

      <Card title="Training track">
        <Select
          label="Role"
          options={TRAINING_TRACKS.map((t) => ({ value: t.id, label: t.title }))}
          value={trackId}
          onChange={(e) => setTrackId(e.target.value as TrackId)}
        />
        <p>{track.summary}</p>
        <p aria-live="polite">
          <strong>
            {finished} of {track.steps.length}
          </strong>{' '}
          steps marked done.
        </p>
        <Alert tone="info" title="Use the current IRS revisions">
          <p>
            Each season the IRS revises these publications. Use the current-year version from irs.gov. This list
            names documents and says what to do with them. It does not replace the IRS training.
          </p>
        </Alert>
        <ol className="plain-list">
          {track.steps.map((s, i) => (
            <li key={s.id}>
              <Checkbox
                label={`${i + 1}. ${s.title}`}
                checked={Boolean(done[`${trackId}:${s.id}`])}
                onChange={(e) => setDone((d) => ({ ...d, [`${trackId}:${s.id}`]: e.target.checked }))}
              />
              <p style={{ margin: '0 0 0 1.75rem' }}>{s.action}</p>
              {s.reference ? (
                <p className="muted" style={{ margin: '0 0 0 1.75rem' }}>
                  Read: {s.reference}
                </p>
              ) : null}
              {s.confirmedBy === 'site_coordinator' ? (
                <p className="muted" style={{ margin: '0 0 0 1.75rem' }}>
                  The site coordinator confirms this step.
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </Card>

      <Card title="Who is ready for duty">
        {error ? (
          <Alert tone="danger" title="Site records could not be loaded">
            <p>{error}</p>
          </Alert>
        ) : null}
        {!ops && !error ? <Spinner label="Loading volunteers" /> : null}
        {ops && ops.volunteers.length === 0 ? <p className="muted">No volunteers are recorded yet.</p> : null}
        {ops && ops.volunteers.length > 0 ? (
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <caption className="visually-hidden">Volunteer readiness for duty</caption>
              <thead>
                <tr>
                  <th scope="col">Volunteer</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">What is missing</th>
                </tr>
              </thead>
              <tbody>
                {ops.volunteers.map((v) => {
                  const gaps = readinessGaps({
                    volunteer: v,
                    certifications: ops.certifications,
                    assignments: ops.assignments,
                    now,
                  });
                  return (
                    <tr key={v.id}>
                      <th scope="row">{v.username}</th>
                      <td>{vitaRoleLabel(v.role)}</td>
                      <td>{gaps.length === 0 ? <Badge tone="success">Ready</Badge> : <Badge tone="warning">Not ready</Badge>}</td>
                      <td>{gaps.length === 0 ? '—' : gaps.map((g) => GAP_LABELS[g]).join('; ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </>
  );
}
