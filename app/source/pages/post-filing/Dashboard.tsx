import { useEffect, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { useAuth, hasRole } from '../../lib/auth';
import {
  getCases,
  getReport,
  getReadiness,
  createCase,
  PFCase,
  CasesResponse,
} from '../../lib/post-filing';
import {
  Spinner,
  Alert,
  Button,
  Modal,
  Input,
  Select,
  Textarea,
} from '../../components/ui-lite';
import { Link, useRouter } from '../../lib/router';
import {
  translateCategory,
  CATEGORY_LABELS_EN,
  CATEGORY_LABELS_ES,
  UI,
  isReturnIdRequired,
  isDueDateRequired,
  getLocalizedError,
} from './i18n';
import {
  getShortReference,
  formatDuration,
  StatusBadge,
  PriorityBadge,
  formatDate,
} from './components';
import { errorMessage } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import './post-filing.css';

export default function PostFilingDashboard() {
  const { user } = useAuth();
  const { locale } = useI18n();
  const isStaff = hasRole(user, [
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ]);
  const isCoordOrAdmin = hasRole(user, ['vita_site_coordinator', 'admin']);

  const [dashboardLang, setDashboardLang] = useState<string>(() => {
    if (locale === 'es') return 'es';
    return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('es')
      ? 'es'
      : 'en';
  });
  const initialLocaleRef = useRef(locale);
  useEffect(() => {
    if (initialLocaleRef.current !== locale) {
      initialLocaleRef.current = locale;
      setDashboardLang(locale);
    }
  }, [locale]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<CasesResponse | null>(null);

  const [report, setReport] = useState<any>(null);
  const [readiness, setReadiness] = useState<any>(null);

  const [showCreate, setShowCreate] = useState(false);

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      const [casesRes, repRes, readRes] = await Promise.all([
        getCases(),
        isCoordOrAdmin ? getReport().catch(() => ({})) : Promise.resolve(null),
        isCoordOrAdmin
          ? getReadiness().catch(() => ({}))
          : Promise.resolve(null),
      ]);
      setData(casesRes);
      setReport(repRes);
      setReadiness(readRes);

      if (!isStaff && casesRes.cases?.[0]?.languageCode) {
        setDashboardLang(casesRes.cases[0].languageCode);
      }
    } catch (err) {
      setError(getLocalizedError(err, dashboardLang, isStaff));
    } finally {
      setLoading(false);
    }
  };

  const ui = UI[dashboardLang as 'en' | 'es'] || UI['en'];

  useEffect(() => {
    void refresh();
  }, [isStaff]);

  if (loading && !data) {
    return (
      <div className="pf-wrapper" lang={dashboardLang}>
        <Helmet>
          <title>{ui.dashboardTitle} - VITA Tax Filing</title>
        </Helmet>
        <Spinner label={ui?.loadingCases || 'Loading cases...'} />
      </div>
    );
  }

  return (
    <div className="pf-wrapper" lang={dashboardLang}>
      <Helmet>
        <title>{ui.dashboardTitle} - VITA Tax Filing</title>
      </Helmet>
      <div className="pf-header">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: '1rem',
          }}
        >
          <div>
            <h1 className="pf-title">{ui.dashboardTitle}</h1>
            <p className="pf-subtitle">
              {isStaff
                ? ui.dashboardSubtitleStaff
                : ui.dashboardSubtitleTaxpayer}
            </p>
          </div>
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
            {!isStaff && (
              <Select
                label={ui.languageSelector}
                value={dashboardLang}
                onChange={(e) => setDashboardLang(e.target.value)}
                options={[
                  { value: 'en', label: 'English' },
                  { value: 'es', label: 'Español' },
                ]}
                aria-label={ui.languageSelector}
              />
            )}
            <Button
              onClick={() => setShowCreate(true)}
              style={!isStaff ? { marginTop: '1.25rem' } : undefined}
            >
              {ui.openNewCase}
            </Button>
          </div>
        </div>
      </div>

      <div aria-live="polite">
        {error && (
          <Alert tone="danger" title={ui.errorTitle}>
            {error}
          </Alert>
        )}
      </div>

      {isStaff && (report || readiness) && (
        <div className="pf-grid" style={{ marginBottom: '2rem' }}>
          {readiness && Object.keys(readiness).length > 0 && (
            <div className="pf-card">
              <h2 className="pf-card-title">Staff Readiness</h2>
              <div className="pf-kv-list" style={{ marginBottom: '1rem' }}>
                <div className="pf-kv-item">
                  <span className="pf-kv-key">Overall Status</span>
                  <span className="pf-kv-val">
                    {readiness.ready ? 'Ready' : 'Not Ready'}
                  </span>
                </div>
              </div>
              <table className="pf-data-table">
                <caption className="visually-hidden">Staff readiness gates</caption>
                <tbody>
                  {readiness.gates &&
                    Object.entries(readiness.gates).map(([k, v]) => (
                      <tr key={k}>
                        <th scope="row">{k.replace(/_/g, ' ').toUpperCase()}</th>
                        <td>{String(v)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
          {report && Object.keys(report).length > 0 && (
            <div className="pf-card">
              <h2 className="pf-card-title">Performance Report</h2>
              <div className="pf-kv-list" style={{ marginBottom: '1rem' }}>
                <div className="pf-kv-item">
                  <span className="pf-kv-key">Average Resolution Time</span>
                  <span className="pf-kv-val">
                    {formatDuration(report.averageResolutionSeconds)}
                  </span>
                </div>
              </div>
              {report.byCategory && (
                <table className="pf-data-table">
                  <caption className="visually-hidden">Cases by category</caption>
                  <thead>
                    <tr>
                      <th scope="col">CATEGORY</th>
                      <th scope="col">COUNT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(report.byCategory).map(([k, v]) => (
                      <tr key={k}>
                        <th scope="row">{k}</th>
                        <td>{String(v)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}

      <div className="pf-card">
        <h2 className="pf-card-title">
          {isStaff ? ui.agencyWorkQueue : ui.yourCases}
        </h2>
        {data?.cases.length === 0 ? (
          <div className="pf-empty">
            <p>{ui.noCases}</p>
            {!isStaff && <p>{ui.taxpayerEmptyPrompt}</p>}
          </div>
        ) : (
          <div className="pf-case-list">
            {data?.cases.map((c) => (
              <Link
                key={c.id}
                to={`/post-filing/${c.id}`}
                className="pf-case-item"
              >
                <div className="pf-case-item-header">
                  <h3 className="pf-case-item-title">
                    {c.summary || translateCategory(c.category, dashboardLang)}
                  </h3>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <PriorityBadge priority={c.priority} lang={dashboardLang} />
                    <StatusBadge status={c.status} lang={dashboardLang} />
                  </div>
                </div>
                <div className="pf-case-item-meta">
                  <span>
                    <strong>{ui.reference}:</strong> {getShortReference(c.id)}
                  </span>
                  <span>
                    <strong>{ui.updated}:</strong>{' '}
                    <time dateTime={c.updatedAt}>
                      {formatDate(c.updatedAt, dashboardLang)}
                    </time>
                  </span>
                  {isStaff && c.returnId && (
                    <span>
                      <strong>Return ID:</strong> {c.returnId}
                    </span>
                  )}
                  {isStaff && c.assignedToUserId && (
                    <span>
                      <strong>Assigned To:</strong> {c.assignedToUserId}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      <CreateCaseModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        dashboardLang={dashboardLang}
        isCoordOrAdmin={isCoordOrAdmin}
        onCreated={() => {
          setShowCreate(false);
          void refresh();
        }}
      />
    </div>
  );
}

function CreateCaseModal({
  open,
  onClose,
  onCreated,
  isCoordOrAdmin,
  dashboardLang,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  isCoordOrAdmin: boolean;
  dashboardLang: string;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [taxpayerUserId, setTaxpayerUserId] = useState('');
  const [returnId, setReturnId] = useState('');
  const [category, setCategory] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [languageCode, setLanguageCode] = useState(dashboardLang);
  const [dueAtDate, setDueAtDate] = useState('');

  useEffect(() => {
    if (open) {
      setTaxpayerUserId('');
      setReturnId('');
      setCategory('');
      setSummary('');
      setDescription('');
      setLanguageCode(dashboardLang);
      setDueAtDate('');
      setError('');
    }
  }, [open, dashboardLang]);

  const needsReturnId = isReturnIdRequired(category);
  const needsDueDate = isDueDateRequired(category);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!category) {
      setError(
        languageCode === 'es'
          ? 'Por favor seleccione una categoría.'
          : 'Please choose a category.',
      );
      return;
    }
    if (needsReturnId && !returnId.trim()) {
      setError(
        languageCode === 'es'
          ? 'ID de Declaración es requerido para enmiendas.'
          : 'Return ID is required for amendments.',
      );
      return;
    }
    if (needsDueDate && !dueAtDate.trim()) {
      setError(
        languageCode === 'es'
          ? 'Fecha de Vencimiento es requerida para este tipo.'
          : 'Due Date is required for notices and deadline issues.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const payload: any = {
        category,
        summary,
        description,
        languageCode,
      };
      if (returnId.trim()) payload.returnId = returnId;
      if (dueAtDate.trim()) payload.dueAt = new Date(dueAtDate).toISOString();
      if (isCoordOrAdmin && taxpayerUserId.trim())
        payload.taxpayerUserId = taxpayerUserId;

      await createCase(payload);
      onCreated();
    } catch (err) {
      setError(getLocalizedError(err, languageCode, isCoordOrAdmin));
    } finally {
      setSubmitting(false);
    }
  };

  const ui = UI[languageCode as 'en' | 'es'] || UI['en'];
  const labels =
    languageCode === 'es' ? CATEGORY_LABELS_ES : CATEGORY_LABELS_EN;

  return (
    <Modal open={open} onClose={onClose} title={ui.openNewCase}>
      <form id="create-case-form" onSubmit={handleSubmit} noValidate>
        <div aria-live="assertive">
          {error && <Alert tone="danger">{error}</Alert>}
        </div>

        <Select
          label={ui.languageSelector}
          value={languageCode}
          onChange={(e) => setLanguageCode(e.target.value)}
          options={[
            { value: 'en', label: 'English' },
            { value: 'es', label: 'Español' },
          ]}
        />

        {isCoordOrAdmin && (
          <Input
            label="Taxpayer User ID (Staff Unlinked Creation)"
            value={taxpayerUserId}
            onChange={(e) => setTaxpayerUserId(e.target.value)}
            hint="Leave blank if unknown or linking to return."
          />
        )}

        <Select
          label={ui.categoryLabel}
          required
          placeholder={languageCode === 'es' ? 'Seleccione una categoría' : 'Select a category'}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          options={Object.entries(labels).map(([val, label]) => ({
            value: val,
            label,
          }))}
        />

        <Input
          label={needsReturnId ? ui.returnIdLabel : ui.returnIdOptionalLabel}
          required={needsReturnId}
          value={returnId}
          onChange={(e) => setReturnId(e.target.value)}
          hint={
            needsReturnId ? ui.returnIdHintRequired : ui.returnIdHintOptional
          }
        />

        {needsDueDate && (
          <Input
            label={ui.dueDateLabel}
            type="date"
            required
            value={dueAtDate}
            onChange={(e) => setDueAtDate(e.target.value)}
          />
        )}

        <Input
          label={ui.summaryLabel}
          required
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder={ui.summaryPlaceholder}
        />

        <Textarea
          label={ui.detailsLabel}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={ui.detailsPlaceholder}
        />
      </form>
      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: '0.75rem',
          marginTop: '1.5rem',
        }}
      >
        <Button variant="secondary" onClick={onClose} disabled={submitting}>
          {ui.cancel}
        </Button>
        <Button type="submit" form="create-case-form" loading={submitting}>
          {ui.createCase}
        </Button>
      </div>
    </Modal>
  );
}
