import { useEffect, useRef, useState, useCallback, type JSX, type KeyboardEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { api } from '../lib/api';
import {
  Card,
  Badge,
  Button,
  Spinner,
  Alert,
} from '../components/ui-lite';
import { Link } from '../lib/router';
import { SponsorsTab } from './VitaSiteAdmin/SponsorsTab';
import { SitesTab } from './VitaSiteAdmin/SitesTab';
import { CertificationsTab } from './VitaSiteAdmin/CertificationsTab';
import { AssignmentsTab } from './VitaSiteAdmin/AssignmentsTab';
import { HoursTab } from './VitaSiteAdmin/HoursTab';
import type { OperationsData } from './VitaSiteAdmin/types';
import { getVitaRoleDisplayName } from '../lib/vitaRoleLabels';
import {PasswordMinimumLengthCard} from '../components/PasswordMinimumLengthCard';
import {hasRole, useAuth} from '../lib/auth';

function Users(props: any) { return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg> }
function CheckCircle(props: any) { return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg> }
function Clock(props: any) { return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> }
function BarChart3(props: any) { return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M3 3v18h18"/><rect width="4" height="7" x="7" y="10" rx="1"/><rect width="4" height="12" x="15" y="5" rx="1"/></svg> }
function AlertTriangle(props: any) { return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" x2="12" y1="9" y2="13"/><line x1="12" x2="12.01" y1="17" y2="17"/></svg> }
function RefreshCcw(props: any) { return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 21v-5h5"/></svg> }
function Download(props: any) { return <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg> }

type ReportPeriod = 'week' | 'month';
type OperationsTab = 'sites' | 'sponsors' | 'certifications' | 'assignments' | 'hours';

type ThroughputReport = {
  period: ReportPeriod;
  generatedAt: string;
  transmittedCount: number;
  acceptedCount: number;
  rejectedCount: number;
  acceptanceRatePct: number | null;
  reviewedCount: number;
  averageReviewSeconds: number | null;
};

type DashboardData = {
  volunteers: {
    volunteers: {
      id: string;
      name: string;
      role: string;
      certLevel: string;
      canPerformQr: boolean;
      ptin: string | null;
    }[];
  };
  pendingQr: {
    items: {
      id: string;
      sessionId: string;
      status: string;
      queuedMinutes: number;
    }[];
  };
  throughput7: ThroughputReport;
  throughput30: ThroughputReport;
};

function formatSeconds(seconds: number | null): string {
  if (seconds === null || seconds === 0) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function buildCsv(report: ThroughputReport): string {
  const periodLabel = report.period === 'month' ? 'Last 30 Days' : 'Last 7 Days';
  const lines: string[] = [];

  lines.push('VITA Site Throughput Report');
  lines.push(`Period,${periodLabel}`);
  lines.push(`Generated,${new Date(report.generatedAt).toLocaleString()}`);
  lines.push('');

  lines.push('E-file Outcomes');
  lines.push('Metric,Value');
  lines.push(`Transmitted,${report.transmittedCount}`);
  lines.push(`Accepted,${report.acceptedCount}`);
  lines.push(`Rejected,${report.rejectedCount}`);
  lines.push(`Acceptance Rate,${report.acceptanceRatePct == null ? 'Not available' : `${report.acceptanceRatePct}%`}`);
  lines.push('');

  lines.push('Quality Review Turnaround');
  lines.push('Metric,Value');
  lines.push(`Reviews Completed,${report.reviewedCount}`);
  lines.push(`Average Review Time,${formatSeconds(report.averageReviewSeconds)}`);

  return lines.join('\r\n');
}

function downloadCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function StatCard({
  label,
  value,
  icon: Icon,
  variant = 'default',
}: {
  label: string;
  value: string | number;
  icon: (props: any) => JSX.Element;
  variant?: 'default' | 'warning' | 'success';
}) {
  return (
    <Card as="div" className="ui-card-stat">
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--color-text-muted)' }}>
        <Icon style={{ width: '20px', height: '20px' }} />
        <span style={{ fontSize: '14px', fontWeight: 500 }}>{label}</span>
      </div>
      <div style={{ fontSize: '32px', fontWeight: 'bold', marginTop: '12px', color: variant === 'warning' ? 'var(--color-warning)' : variant === 'success' ? 'var(--color-success)' : 'inherit' }}>
        {value}
      </div>
    </Card>
  );
}

const QUALITY_REVIEW_STATUS_LABELS: Record<string, string> = {
  review_ready_for_qr: 'Ready for quality review',
  review_reviewing: 'Quality review in progress',
  review_ready_for_call: 'Ready for taxpayer call',
  review_info_requested: 'Waiting for taxpayer information',
  review_signature_requested: 'Waiting for taxpayer signature',
};

const OPERATIONS_TABS = [
  ['sites', 'Sites & capacity'],
  ['sponsors', 'Sponsors'],
  ['certifications', 'Certifications'],
  ['assignments', 'Assignments'],
  ['hours', 'Hours'],
] as const;

export default function VitaSiteAdmin() {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [operations, setOperations] = useState<OperationsData | null>(null);
  const [operationsTab, setOperationsTab] = useState<OperationsTab>('sites');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('week');
  const [generatingReport, setGeneratingReport] = useState(false);

  const mountedRef = useRef(true);
  const tabRefs = useRef<Record<OperationsTab, HTMLButtonElement | null>>({
    sites: null,
    sponsors: null,
    certifications: null,
    assignments: null,
    hours: null,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [dashboard, operationalRecords] = await Promise.all([
        api.get<DashboardData>('/api/admin/site/dashboard'),
        api.get<OperationsData>('/api/admin/site/operations'),
      ]);
      if (!mountedRef.current) return;
      setData(dashboard);
      setOperations(operationalRecords);
    } catch (err: any) {
      if (!mountedRef.current) return;
      setError(err);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const handleDownloadReport = () => {
    if (!data) return;
    setGeneratingReport(true);
    try {
      const activeReport = reportPeriod === 'week' ? data.throughput7 : data.throughput30;
      const csv = buildCsv(activeReport);
      downloadCsv(csv, `throughput-report-${reportPeriod}-${new Date().toISOString().split('T')[0]}.csv`);
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % OPERATIONS_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + OPERATIONS_TABS.length) % OPERATIONS_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = OPERATIONS_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = OPERATIONS_TABS[nextIndex][0];
    setOperationsTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  if (loading && (!data || !operations)) {
    return (
      <div style={{ padding: '64px', display: 'flex', justifyContent: 'center' }}>
        <Spinner label="Loading dashboard..." />
      </div>
    );
  }

  if (error && (!data || !operations)) {
    return (
      <div style={{ padding: '64px', maxWidth: '800px', margin: '0 auto' }}>
        <Alert tone="danger" title="Could not load dashboard">
          {error.message || 'An error occurred while fetching site administration data.'}
        </Alert>
        <div style={{ marginTop: '16px' }}>
          <Button onClick={fetchData} variant="secondary">Retry</Button>
        </div>
      </div>
    );
  }

  const { volunteers, pendingQr, throughput7, throughput30 } = data!;
  const activeReport = reportPeriod === 'week' ? throughput7 : throughput30;

  return (
    <>
      <Helmet>
        <title>Site coordinator dashboard - VITA Tax Filing</title>
      </Helmet>

      <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '24px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <h1 style={{ fontSize: '28px', fontWeight: 'bold', margin: '0 0 4px 0' }}>Site coordinator dashboard</h1>
            <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>Monitor throughput, quality review workload, and active roster.</p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={fetchData} disabled={loading}>
              <RefreshCcw
                className={loading ? 'ui-spin-icon' : undefined}
                style={{ width: '16px', height: '16px', marginRight: '8px' }}
              />
              Refresh
            </Button>
            <Button onClick={handleDownloadReport} disabled={generatingReport}>
              <Download style={{ width: '16px', height: '16px', marginRight: '8px' }} />
              Export Report
            </Button>
          </div>
        </div>

        {/* Throughput Overview */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
              <BarChart3 style={{ width: '20px', height: '20px' }} />
              Throughput & Compliance
            </h2>
            <div
              role="group"
              aria-label="Report time range"
              style={{ display: 'flex', background: 'var(--color-surface-sunken)', padding: '4px', borderRadius: '6px', gap: '4px' }}
            >
              <button
                type="button"
                aria-pressed={reportPeriod === 'week'}
                style={{
                  border: '1px solid transparent',
                  background: reportPeriod === 'week' ? 'var(--color-surface)' : 'transparent',
                  padding: '6px 12px',
                  minHeight: '36px',
                  borderRadius: '4px',
                  fontSize: '14px',
                  fontWeight: 500,
                  cursor: 'pointer',
                  color: reportPeriod === 'week' ? 'var(--color-text)' : 'var(--color-text-muted)',
                  boxShadow: reportPeriod === 'week' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                }}
                onClick={() => setReportPeriod('week')}
              >
                7 Days
              </button>
              <button
                type="button"
                aria-pressed={reportPeriod === 'month'}
                style={{
                  border: '1px solid transparent',
                  background: reportPeriod === 'month' ? 'var(--color-surface)' : 'transparent',
                  padding: '6px 12px',
                  minHeight: '36px',
                  borderRadius: '4px',
                  fontSize: '14px',
                  fontWeight: 500,
                  cursor: 'pointer',
                  color: reportPeriod === 'month' ? 'var(--color-text)' : 'var(--color-text-muted)',
                  boxShadow: reportPeriod === 'month' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                }}
                onClick={() => setReportPeriod('month')}
              >
                30 Days
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: '16px' }}>
            <StatCard
              label="Reviews Completed"
              value={activeReport.reviewedCount}
              icon={CheckCircle}
            />
            <StatCard
              label="Average quality review time"
              value={formatSeconds(activeReport.averageReviewSeconds)}
              icon={Clock}
            />
            <StatCard
              label="E-file Acceptance Rate"
              value={activeReport.acceptanceRatePct == null ? '—' : `${activeReport.acceptanceRatePct}%`}
              icon={CheckCircle}
              variant={activeReport.acceptanceRatePct != null && activeReport.acceptanceRatePct >= 95 ? 'success' : 'default'}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(500px, 100%), 1fr))', gap: '24px' }}>
          {/* Pending QR Queue */}
          <Card
            title={
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Clock style={{ width: '20px', height: '20px' }} />
                Pending Quality Review ({pendingQr.items.length})
              </div>
            }
          >
            <div style={{ padding: '16px', borderBottom: '1px solid var(--color-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--color-surface-sunken)' }}>
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--color-text-muted)' }}>
                Returns waiting for a VITA Site Coordinator or VITA Quality Reviewer sign-off.
              </p>
            </div>
            {pendingQr.items.length === 0 ? (
              <div style={{ padding: '48px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                <CheckCircle style={{ width: '48px', height: '48px', margin: '0 auto 16px' }} />
                <p style={{ margin: 0 }}>Quality review queue is clear.</p>
              </div>
            ) : (
              <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                {pendingQr.items.map((item, i) => (
                  <div key={item.id} style={{ padding: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderTop: i > 0 ? '1px solid var(--color-border)' : 'none' }}>
                    <div>
                      <div style={{ fontWeight: 500 }}>Tax return session</div>
                      <div className="tabular-nums" style={{ fontSize: '12px', color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                        <Clock style={{ width: '12px', height: '12px' }} />
                        In queue: {item.queuedMinutes}m
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <Badge tone={item.status === 'review_reviewing' ? 'warning' : 'neutral'}>
                        {QUALITY_REVIEW_STATUS_LABELS[String(item.status)] ?? String(item.status || 'unknown').replace(/_/g, ' ')}
                      </Badge>
                      <Link
                        to={`/prepare/${item.sessionId}`}
                        className="ui-btn ui-btn-secondary"
                        style={{ fontSize: '14px', padding: '4px 12px', textDecoration: 'none' }}
                      >
                        Review
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Volunteer Roster */}
          <Card
            title={
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Users style={{ width: '20px', height: '20px' }} />
                Volunteer Roster
              </div>
            }
          >
            <div style={{ padding: '16px', borderBottom: '1px solid var(--color-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--color-surface-sunken)' }}>
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--color-text-muted)' }}>
                Active VITA Certified Preparers and VITA Quality Reviewers at this site.
              </p>
            </div>
            {volunteers.volunteers.length === 0 ? (
              <div style={{ padding: '24px', display: 'flex', alignItems: 'center', gap: '12px', color: 'var(--color-warning)' }}>
                <AlertTriangle style={{ width: '20px', height: '20px' }} />
                <span style={{ fontSize: '14px' }}>No volunteers assigned to this site.</span>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', textAlign: 'left', borderCollapse: 'collapse', fontSize: '14px' }}>
                  <caption className="visually-hidden">Active volunteer roster</caption>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-surface-sunken)' }}>
                      <th scope="col" style={{ padding: '12px 16px', fontWeight: 500, color: 'var(--color-text-muted)' }}>Name</th>
                      <th scope="col" style={{ padding: '12px 16px', fontWeight: 500, color: 'var(--color-text-muted)' }}>Role</th>
                      <th scope="col" style={{ padding: '12px 16px', fontWeight: 500, color: 'var(--color-text-muted)' }}>Cert Level</th>
                      <th scope="col" style={{ padding: '12px 16px', fontWeight: 500, color: 'var(--color-text-muted)', textAlign: 'center' }}>QR Cert</th>
                    </tr>
                  </thead>
                  <tbody>
                    {volunteers.volunteers.map((vol, i) => (
                      <tr key={vol.id} style={{ borderTop: i > 0 ? '1px solid var(--color-border)' : 'none' }}>
                        <th scope="row" style={{ padding: '12px 16px', fontWeight: 500 }}>{vol.name}</th>
                        <td style={{ padding: '12px 16px', color: 'var(--color-text-muted)' }}>
                          {getVitaRoleDisplayName(String(vol.role || 'unknown'))}
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <Badge tone={vol.certLevel === 'advanced' ? 'success' : 'neutral'}>
                            {vol.certLevel || 'none'}
                          </Badge>
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                          {vol.canPerformQr ? (
                            <Badge tone="success">Yes</Badge>
                          ) : (
                            <Badge tone="neutral">No</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <section aria-labelledby="operations-heading" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <h2 id="operations-heading" style={{ fontSize: '22px', marginBottom: '4px' }}>Site operations</h2>
            <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>
              Manage the authoritative sponsor, site, certification, assignment, hours, and capacity records for your organization.
            </p>
          </div>
          <div role="tablist" aria-label="Site operations records" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {OPERATIONS_TABS.map(([value, label], index) => {
              const selected = operationsTab === value;
              return (
                <button
                  key={value}
                  ref={(el) => {
                    tabRefs.current[value] = el;
                  }}
                  id={`tab-${value}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`panel-${value}`}
                  tabIndex={selected ? 0 : -1}
                  data-testid={`tab-${value}`}
                  className={`ui-btn ${selected ? 'ui-btn-primary' : 'ui-btn-secondary'}`}
                  onClick={() => setOperationsTab(value)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div
            role="tabpanel"
            id={`panel-${operationsTab}`}
            aria-labelledby={`tab-${operationsTab}`}
          >
            {operationsTab === 'sites' && <SitesTab data={operations!} refresh={fetchData} />}
            {operationsTab === 'sponsors' && <SponsorsTab data={operations!} refresh={fetchData} />}
            {operationsTab === 'certifications' && <CertificationsTab data={operations!} refresh={fetchData} />}
            {operationsTab === 'assignments' && <AssignmentsTab data={operations!} refresh={fetchData} />}
            {operationsTab === 'hours' && <HoursTab data={operations!} refresh={fetchData} />}
          </div>
        </section>

        {hasRole(user, ['admin']) ? <PasswordMinimumLengthCard /> : null}
      </div>
    </>
  );
}
