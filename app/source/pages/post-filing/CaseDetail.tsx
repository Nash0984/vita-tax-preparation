import { useEffect, useState } from 'react';
import { useAuth, hasRole } from '../../lib/auth';
import { getCaseDetail, updateCase, addCaseNote, CaseDetailResponse } from '../../lib/post-filing';
import { Spinner, Alert, Button, Input, Select, Textarea, Modal } from '../../components/ui-lite';
import { Link, useRouter } from '../../lib/router';
import { translateCategory, getStatusTone, UI, getCategoryGuidance, getResolutionCodeOptions, getLocalizedError, translateEvent } from './i18n';
import { getShortReference, StatusBadge, PriorityBadge, formatDate } from './components';
import { errorMessage } from '../../lib/api';
import './post-filing.css';

export default function PostFilingCaseDetail({ id }: { id: string }) {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const isStaff = hasRole(user, ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin']);
  const isCoordOrAdmin = hasRole(user, ['vita_site_coordinator', 'admin']);
  const isReviewerOrAbove = hasRole(user, ['vita_quality_reviewer', 'vita_site_coordinator', 'admin']);

  
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<CaseDetailResponse | null>(null);

  const [showUpdate, setShowUpdate] = useState(false);
  const [showResolve, setShowResolve] = useState(false);

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getCaseDetail(id);
      setData(res);
    } catch (err) {
      setError(getLocalizedError(err, getBrowserLang(), isStaff));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, [id]);

  const getBrowserLang = () => {
    if (typeof navigator !== 'undefined') {
      return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en';
    }
    return 'en';
  };
  const fallbackUi = UI[getBrowserLang()];

  if (loading && !data) {
    return (
      <div className="pf-wrapper">
        <Spinner label={fallbackUi.loadingCaseDetails} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="pf-wrapper">
        <Alert tone="danger" title={fallbackUi.errorTitle}>
          <p>{error}</p>
          <Button onClick={() => navigate('/post-filing')}>{fallbackUi.backToDash}</Button>
        </Alert>
      </div>
    );
  }

  if (!data) return null;

  const { case: c, events, assignees } = data;
  const tone = getStatusTone(c.status);
  const langKey = c.languageCode === 'es' ? 'es' : 'en';
  const ui = UI[langKey];

  return (
    <div className="pf-wrapper">
      <div style={{ marginBottom: '1.5rem' }}>
        <Link to="/post-filing">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'text-bottom', marginRight: '4px' }} aria-hidden="true">
            <line x1="19" y1="12" x2="5" y2="12"></line>
            <polyline points="12 19 5 12 12 5"></polyline>
          </svg>
          {ui.backToDash}
        </Link>
      </div>

      <div className="pf-header">
        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', alignItems: 'center' }}>
          <StatusBadge status={c.status} lang={c.languageCode} />
          <PriorityBadge priority={c.priority} lang={c.languageCode} />
          <span className="pf-badge pf-badge-neutral">{translateCategory(c.category, c.languageCode)}</span>
        </div>
        <h1 className="pf-title">{c.summary || ui.dashboardTitle}</h1>
        <p className="pf-subtitle">{ui.caseReference} {getShortReference(c.id)}</p>
      </div>

      <div className={`pf-status-box`} data-tone={tone}>
        <strong>{ui.currentStatus}: </strong> 
        {c.status === 'resolved' || c.status === 'closed' 
          ? ui.statusGuidanceResolved
          : c.status === 'waiting_for_taxpayer'
          ? ui.statusGuidanceWaiting
          : ui.statusGuidanceReviewing}
      </div>

      <div className="pf-detail-grid">
        <div>
          <div className="pf-card" style={{ marginBottom: '1.5rem' }}>
            <h2 className="pf-card-title">{ui.caseDetails}</h2>
            <div style={{ marginBottom: '1.5rem' }}>
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                {c.description || '—'}
              </p>
            </div>
            
            <div className="pf-kv-list">
              <div className="pf-kv-item">
                <span className="pf-kv-key">{ui.reference}</span>
                <span className="pf-kv-val">{getShortReference(c.id)}</span>
              </div>
              {isStaff && (
                <div className="pf-kv-item">
                  <span className="pf-kv-key">Return ID (Staff Only)</span>
                  <span className="pf-kv-val">{c.returnId || '—'}</span>
                </div>
              )}
              <div className="pf-kv-item">
                <span className="pf-kv-key">{ui.created}</span>
                <time className="pf-kv-val" dateTime={c.createdAt}>{formatDate(c.createdAt, langKey)}</time>
              </div>
              <div className="pf-kv-item">
                <span className="pf-kv-key">{ui.lastUpdated}</span>
                <time className="pf-kv-val" dateTime={c.updatedAt}>{formatDate(c.updatedAt, langKey)}</time>
              </div>
              {c.dueAt && (
                <div className="pf-kv-item">
                  <span className="pf-kv-key">{ui.dueDate}</span>
                  <time className="pf-kv-val" dateTime={c.dueAt} style={{ color: 'var(--pf-danger)' }}>{formatDate(c.dueAt, langKey)}</time>
                </div>
              )}
              {c.resolvedAt && (
                <>
                  <div className="pf-kv-item">
                    <span className="pf-kv-key">{ui.resolved}</span>
                    <time className="pf-kv-val" dateTime={c.resolvedAt}>{formatDate(c.resolvedAt, langKey)}</time>
                  </div>
                  <div className="pf-kv-item">
                    <span className="pf-kv-key">{ui.resolutionSummary}</span>
                    <span className="pf-kv-val">{c.resolutionSummary}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="pf-card" style={{ marginBottom: '1.5rem' }}>
            <h2 className="pf-card-title">{ui.guidanceTitle}</h2>
            <p style={{ margin: 0 }}>{getCategoryGuidance(c.category, c.languageCode)}</p>
          </div>

          <div className="pf-card">
            <h2 className="pf-card-title">{ui.activityTimeline}</h2>
            {events.length === 0 ? (
              <p className="pf-muted">{ui.noEvents}</p>
            ) : (
              <ul className="pf-timeline">
                {events.map((ev) => (
                  <li key={ev.id} className="pf-timeline-item">
                    <time className="pf-timeline-date" dateTime={ev.createdAt}>{formatDate(ev.createdAt, langKey)}</time>
                    <div className="pf-timeline-content">
                      <strong style={{ display: 'block', marginBottom: '0.25rem' }}>
                        {translateEvent(ev.eventType, langKey)}
                      </strong>
                      {ev.publicMessage && (
                        <p style={{ margin: 0, color: 'var(--pf-text)' }}>{ev.publicMessage}</p>
                      )}
                      {isStaff && ev.actorUserId && (
                        <span style={{ fontSize: '0.8rem', color: 'var(--pf-muted)', display: 'block', marginTop: '0.5rem' }}>
                          Actor: {ev.actorUserId}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div>
          {isStaff ? (
            <div className="pf-card" style={{ marginBottom: '1.5rem' }}>
              <h2 className="pf-card-title">Staff Actions</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <Button block variant="secondary" onClick={() => setShowUpdate(true)}>
                  Update Status / Assign
                </Button>
                {c.status !== 'resolved' && c.status !== 'closed' && isReviewerOrAbove && (
                  <Button block variant="primary" onClick={() => setShowResolve(true)}>
                    Resolve Case
                  </Button>
                )}
              </div>
            </div>
          ) : (
             <div className="pf-card" style={{ marginBottom: '1.5rem' }}>
              <h2 className="pf-card-title">{ui.needHelp}</h2>
              <p className="pf-muted" style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                {ui.taxpayerNotePrompt}
              </p>
              <NoteForm caseId={c.id} onSaved={refresh} ui={ui} langKey={langKey} />
            </div>
          )}

          {isStaff && (
            <div className="pf-card">
              <h2 className="pf-card-title">Add Note (Internal or Public)</h2>
              <NoteForm caseId={c.id} onSaved={refresh} isStaff ui={ui} langKey={langKey} />
            </div>
          )}
        </div>
      </div>

      {isStaff && showUpdate && (
        <UpdateModal 
          caseId={c.id} 
          currentStatus={c.status} 
          currentPriority={c.priority} 
          currentAssignee={c.assignedToUserId}
          currentDueAt={c.dueAt}
          isCoordOrAdmin={isCoordOrAdmin}
          assignees={assignees || []}
          ui={ui}
          onClose={() => setShowUpdate(false)} 
          onUpdated={() => { setShowUpdate(false); refresh(); }} 
        />
      )}
      
      {isStaff && showResolve && (
        <ResolveModal 
          caseId={c.id} 
          category={c.category}
          ui={ui}
          onClose={() => setShowResolve(false)} 
          onUpdated={() => { setShowResolve(false); refresh(); }} 
        />
      )}
    </div>
  );
}

function NoteForm({ caseId, onSaved, isStaff = false, ui, langKey }: { caseId: string; onSaved: () => void; isStaff?: boolean; ui: any; langKey: string }) {
  const [note, setNote] = useState('');
  const [visibility, setVisibility] = useState(isStaff ? 'internal' : 'public');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    setSaving(true);
    setErr('');
    try {
      await addCaseNote(caseId, { note, visibility });
      setNote('');
      onSaved();
    } catch (e) {
      setErr(getLocalizedError(e, langKey, isStaff));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <div aria-live="assertive">
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
      <Textarea
        label={!isStaff ? ui.message : 'Message'}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={4}
        required
      />
      {isStaff && (
        <div style={{ marginTop: '0.75rem' }}>
          <Select 
            label="Visibility" 
            value={visibility} 
            onChange={(e) => setVisibility(e.target.value)}
            options={[
              { value: 'internal', label: 'Internal Staff Note' },
              { value: 'public', label: 'Message to Taxpayer' }
            ]}
          />
        </div>
      )}
      <Button type="submit" loading={saving} style={{ marginTop: '1rem' }} block>
        {isStaff ? 'Add Note' : ui.sendMessage}
      </Button>
    </form>
  );
}

function UpdateModal({ 
  caseId, currentStatus, currentPriority, currentAssignee, currentDueAt, isCoordOrAdmin, assignees, ui, onClose, onUpdated 
}: { 
  caseId: string; 
  currentStatus: string; 
  currentPriority: string; 
  currentAssignee?: string;
  currentDueAt?: string;
  isCoordOrAdmin: boolean;
  assignees: { id: string; name?: string }[];
  ui: any;
  onClose: () => void; 
  onUpdated: () => void; 
}) {
  const [status, setStatus] = useState(currentStatus);
  const [priority, setPriority] = useState(currentPriority || 'normal');
  const [assignedToUserId, setAssignedToUserId] = useState(currentAssignee || '');
  const [dueAtDate, setDueAtDate] = useState(currentDueAt ? new Date(currentDueAt).toISOString().split('T')[0] : '');
  const [escalationReason, setEscalationReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr('');
    try {
      const updates: any = { status, priority };
      if (isCoordOrAdmin) {
        updates.assignedToUserId = assignedToUserId;
        if (dueAtDate) {
          updates.dueAt = new Date(dueAtDate).toISOString();
        }
      }
      if (status === 'escalated') {
        if (!escalationReason.trim()) throw new Error("Escalation reason is required");
        updates.escalationReason = escalationReason;
      }
      
      await updateCase(caseId, updates);
      onUpdated();
    } catch (e) {
      setErr(getLocalizedError(e, 'en', true)); // Update modal is always staff
    } finally {
      setSaving(false);
    }
  };

  const statusOptions = isCoordOrAdmin 
    ? [
        { value: 'open', label: 'Open' },
        { value: 'in_review', label: 'In Review' },
        { value: 'waiting_for_taxpayer', label: 'Waiting on Taxpayer' },
        { value: 'escalated', label: 'Escalated' },
        { value: 'closed', label: 'Closed' }
      ]
    : [
        { value: 'open', label: 'Open' },
        { value: 'in_review', label: 'In Review' },
        { value: 'waiting_for_taxpayer', label: 'Waiting on Taxpayer' }
      ];

  return (
    <Modal open title="Update Case" onClose={onClose}>
      <form id="update-form" onSubmit={submit}>
        <div aria-live="assertive">
          {err && <Alert tone="danger">{err}</Alert>}
        </div>
        <Select 
          label="Status" 
          value={status} 
          onChange={(e) => setStatus(e.target.value)}
          options={statusOptions}
        />
        
        {status === 'escalated' && (
          <Textarea 
            label="Escalation Reason" 
            required
            value={escalationReason}
            onChange={(e) => setEscalationReason(e.target.value)}
            placeholder="Why is this case being escalated?"
          />
        )}
        
        <Select 
          label="Priority" 
          value={priority} 
          onChange={(e) => setPriority(e.target.value)}
          options={[
            { value: 'low', label: 'Low' },
            { value: 'normal', label: 'Normal' },
            { value: 'high', label: 'High' },
            { value: 'urgent', label: 'Urgent' },
          ]}
        />
        
        {isCoordOrAdmin && (
          <>
            <Select 
              label="Assigned To" 
              value={assignedToUserId} 
              onChange={(e) => setAssignedToUserId(e.target.value)}
              options={[
                { value: '', label: '-- Unassigned --' },
                ...assignees.map(a => ({ value: a.id, label: a.name || getShortReference(a.id) }))
              ]}
            />
            <Input 
              label="Due Date"
              type="date"
              value={dueAtDate}
              onChange={(e) => setDueAtDate(e.target.value)}
            />
          </>
        )}
      </form>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
        <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" form="update-form" loading={saving}>Save Changes</Button>
      </div>
    </Modal>
  );
}

function ResolveModal({ caseId, category, ui, onClose, onUpdated }: { caseId: string; category: string; ui: any; onClose: () => void; onUpdated: () => void; }) {
  const options = getResolutionCodeOptions(category);
  const [resolutionCode, setResolutionCode] = useState(options[0]?.value || '');
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr('');
    try {
      if (!resolutionCode) throw new Error("A resolution code is required.");
      await updateCase(caseId, { 
        status: 'resolved',
        resolutionCode, 
        resolutionSummary 
      });
      onUpdated();
    } catch (e) {
      setErr(getLocalizedError(e, 'en', true)); // Resolve modal is always staff
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open title="Resolve Case" onClose={onClose}>
      <form id="resolve-form" onSubmit={submit}>
        <div aria-live="assertive">
          {err && <Alert tone="danger">{err}</Alert>}
        </div>
        <p className="pf-muted" style={{ marginBottom: '1rem' }}>
          Marking this case as resolved records the outcome. It does not automatically notify the taxpayer.
        </p>
        <Select 
          label="Resolution Code" 
          value={resolutionCode} 
          onChange={(e) => setResolutionCode(e.target.value)}
          options={options}
        />
        <Textarea 
          label="Resolution Summary" 
          value={resolutionSummary} 
          onChange={(e) => setResolutionSummary(e.target.value)}
          required
          placeholder="Explain how this case was resolved..."
        />
      </form>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
        <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" form="resolve-form" loading={saving} variant="primary">Resolve</Button>
      </div>
    </Modal>
  );
}
