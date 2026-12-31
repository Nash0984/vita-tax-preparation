import { useEffect, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  containsPersonalDetails,
  PERSONAL_DETAILS_MESSAGE,
} from '@shared/privacy';
import { hasRole, useAuth } from '../lib/auth';
import { api, errorMessage } from '../lib/api';
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  Select,
  Spinner,
} from '../components/ui-lite';

type ApprovalStatus = 'approved' | 'unapproved_reference_candidate';
type Jurisdiction = 'US' | 'PA' | 'MD';

interface KnowledgeStatusResponse {
  totalChunks: number;
  embeddedChunks: number;
  byJurisdiction: Record<string, number>;
  byApprovalStatus: Record<string, number>;
  embeddingConfigured: boolean;
  embeddingModel: string;
  generationConfigured: boolean;
  generationModel: string;
  rulesJawnConfigured: boolean;
  rulesJawnSource: string | null;
}

interface EvidenceItem {
  label: string;
  id: string;
  sourceKey: string;
  corpusKind: string;
  jurisdiction: string;
  taxYear: number | null;
  approvalStatus: ApprovalStatus;
  pubCode: string;
  title: string;
  sectionHeading: string;
  citation: string;
  ruleId: string | null;
  pageNumber: number | null;
  content: string;
  sourceUrl: string | null;
  effectiveFrom: string | null;
  verifiedAt: string | null;
  score: number;
  retrievalSources: Array<'pgvector' | 'fts' | 'rules-jawn'>;
}

interface SymbolicSummary {
  engine: 'rules-jawn' | 'local-neurosymbolic-gateway';
  ruleId: string;
  releaseVersion: string | null;
  status: string;
  value: unknown;
  z3Requested: boolean;
  z3Checked: boolean;
  z3Status: string;
  jsAgreement: boolean | null;
  proofChecked: boolean;
  rulesApplied: string[];
  unsatCore: string[];
  counterfactuals: unknown[];
  attestedQuotes: string[];
}

interface ExplanationGate {
  allowed: boolean;
  reasonCode?: string;
  checked: string[];
  notChecked: string[];
  proofDigest?: string | null;
  attestedQuoteCount?: number;
}

interface VerificationSummary {
  passed: boolean;
  checkedFigures: string[];
  unverifiedFigures: string[];
  unknownCitations: string[];
  failedQuotes: string[];
  uncitedSentenceCount: number;
  citationCount: number;
}

interface SearchResponse {
  evidence: EvidenceItem[];
  retrievalMode: 'hybrid_pgvector_fts' | 'fts_only';
  rulesJawnIncluded: boolean;
  embeddingConfigured: boolean;
  rulesJawnConfigured: boolean;
}

interface AskResponse {
  status:
    | 'verified_answer'
    | 'provider_not_configured'
    | 'no_matching_evidence'
    | 'verification_failed';
  answer: string | null;
  evidence: EvidenceItem[];
  retrievalMode: 'hybrid_pgvector_fts' | 'fts_only';
  rulesJawnIncluded: boolean;
  symbolicVerification: SymbolicSummary | null;
  explanationGate: ExplanationGate | null;
  verification: VerificationSummary | null;
  attempts?: number;
  generationModel: string | null;
  embeddingModel: string | null;
}

interface SyncResponse {
  upsertedChunks: number;
  rulesJawnChunksAdded: number;
  embeddingsReused: number;
  embeddingsGenerated: number;
  totalChunks: number;
  embeddedChunks: number;
}

const JURISDICTION_OPTIONS = [
  { value: '', label: 'All places' },
  { value: 'US', label: 'Federal (IRS)' },
  { value: 'PA', label: 'Pennsylvania (PA-40)' },
  { value: 'MD', label: 'Maryland (Form 502)' },
];

const TAX_YEAR_OPTIONS = [
  { value: '', label: 'All years' },
  { value: '2026', label: '2026' },
  { value: '2025', label: '2025' },
  { value: '2024', label: '2024' },
];

const APPROVAL_OPTIONS = [
  { value: '', label: 'All sources' },
  { value: 'approved', label: 'Approved only' },
  { value: 'unapproved_reference_candidate', label: 'Needs review' },
];

function approvalLabel(status: ApprovalStatus): string {
  return status === 'approved' ? 'Approved' : 'Needs review';
}

function z3Label(z3Status: string): string {
  if (z3Status === 'verified') return 'Z3 proof checked';
  if (z3Status === 'disagreement') return 'Z3 mismatch';
  if (z3Status === 'not_configured') return 'No Z3 server';
  if (z3Status === 'not_requested') return 'Z3 off';
  if (z3Status === 'unsupported') return 'Not Z3 checked';
  return 'Z3 unavailable';
}

function sourceLabel(src: 'pgvector' | 'fts' | 'rules-jawn'): string {
  if (src === 'pgvector') return 'Vector';
  if (src === 'rules-jawn') return 'rules-jawn';
  return 'Text';
}

function formatRuleValue(value: unknown): string {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

export default function VitaKnowledgeAssistant() {
  const { user } = useAuth();
  const canSync = hasRole(user, ['vita_site_coordinator', 'admin']);

  const [status, setStatus] = useState<KnowledgeStatusResponse | null>(null);
  const [query, setQuery] = useState('');
  const [jurisdiction, setJurisdiction] = useState('');
  const [taxYear, setTaxYear] = useState('');
  const [approvalStatus, setApprovalStatus] = useState('');
  const [queryError, setQueryError] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [result, setResult] = useState<AskResponse | null>(null);
  const [modeLabel, setModeLabel] = useState<'ask' | 'search' | null>(null);

  async function loadStatus() {
    try {
      const data = await api.get<KnowledgeStatusResponse>(
        '/api/vita/knowledge/status',
      );
      setStatus(data);
    } catch {
      // Status card stays calm if unavailable.
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  function validateQuery(): string | null {
    const trimmed = query.trim();
    if (!trimmed) {
      setQueryError('Type a tax rule question first.');
      return null;
    }
    if (containsPersonalDetails(trimmed)) {
      setQueryError(PERSONAL_DETAILS_MESSAGE);
      return null;
    }
    setQueryError(null);
    return trimmed;
  }

  async function onAsk(event: FormEvent) {
    event.preventDefault();
    const trimmed = validateQuery();
    if (!trimmed) return;

    setLoading(true);
    setError(null);
    setModeLabel('ask');
    try {
      const body: Record<string, unknown> = {
        question: trimmed,
        limit: 8,
      };
      if (jurisdiction) body.jurisdiction = jurisdiction as Jurisdiction;
      if (taxYear) body.taxYear = Number(taxYear);
      if (approvalStatus) body.approvalStatus = approvalStatus as ApprovalStatus;

      const data = await api.post<AskResponse>('/api/vita/knowledge/ask', body);
      setResult(data);
    } catch (err) {
      setError(errorMessage(err));
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  async function onSearchOnly() {
    const trimmed = validateQuery();
    if (!trimmed) return;

    setLoading(true);
    setError(null);
    setModeLabel('search');
    try {
      const params = new URLSearchParams({ q: trimmed, limit: '8' });
      if (jurisdiction) params.set('jurisdiction', jurisdiction);
      if (taxYear) params.set('taxYear', taxYear);
      if (approvalStatus) params.set('approvalStatus', approvalStatus);

      const data = await api.get<SearchResponse>(
        `/api/vita/knowledge/search?${params.toString()}`,
      );
      setResult({
        status: data.evidence.length > 0 ? 'provider_not_configured' : 'no_matching_evidence',
        answer: null,
        evidence: data.evidence,
        retrievalMode: data.retrievalMode,
        rulesJawnIncluded: data.rulesJawnIncluded,
        symbolicVerification: null,
        explanationGate: null,
        verification: null,
        generationModel: null,
        embeddingModel: null,
      });
    } catch (err) {
      setError(errorMessage(err));
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  async function onSync() {
    setSyncing(true);
    setSyncMessage(null);
    setError(null);
    try {
      const summary = await api.post<SyncResponse>('/api/vita/knowledge/sync', {});
      setSyncMessage(
        `Saved ${summary.totalChunks} chunks (${summary.embeddedChunks} vectors, ${summary.embeddingsReused} reused).`,
      );
      await loadStatus();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSyncing(false);
    }
  }

  const answerLines = result?.answer
    ? result.answer
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  return (
    <>
      <Helmet>
        <title>Tax rule search and Q&amp;A - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Tax rule search and Q&amp;A</h1>
      <p className="muted">
        Search IRS guides, state tax booklets, and VITA rules. Do not enter SSNs,
        emails, or phone numbers.
      </p>

      <Card title="Search setup">
        <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <Badge tone="info">
            {status ? `${status.totalChunks} rule chunks` : 'Rule index ready'}
          </Badge>
          <Badge tone={status?.embeddingConfigured ? 'success' : 'neutral'}>
            {status
              ? `${status.embeddedChunks} ${status.embeddingModel} vectors`
              : 'Vector search ready'}
          </Badge>
          <Badge tone={status?.rulesJawnConfigured ? 'success' : 'neutral'}>
            {status?.rulesJawnConfigured
              ? 'rules-jawn connected'
              : 'rules-jawn not connected'}
          </Badge>
        </div>

        <div role="search" aria-label="Tax rule search">
          <form onSubmit={onAsk} noValidate>
            <Input
              label="What tax rule do you want to check?"
              hint="Keep it short. Ask about credits, forms, or filing rules."
              value={query}
              maxLength={1000}
              required
              error={queryError ?? undefined}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Example: What is the PA-40 flat tax rate?"
            />

            <div className="row" style={{ gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
              <div style={{ flex: '1 1 180px' }}>
                <Select
                  label="State or federal"
                  value={jurisdiction}
                  options={JURISDICTION_OPTIONS}
                  onChange={(event) => setJurisdiction(event.target.value)}
                />
              </div>
              <div style={{ flex: '1 1 140px' }}>
                <Select
                  label="Tax year"
                  value={taxYear}
                  options={TAX_YEAR_OPTIONS}
                  onChange={(event) => setTaxYear(event.target.value)}
                />
              </div>
              <div style={{ flex: '1 1 180px' }}>
                <Select
                  label="Source check"
                  value={approvalStatus}
                  options={APPROVAL_OPTIONS}
                  onChange={(event) => setApprovalStatus(event.target.value)}
                />
              </div>
            </div>

            <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap', marginTop: '1rem' }}>
              <Button type="submit" loading={loading && modeLabel === 'ask'}>
                Ask and search
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={loading}
                onClick={onSearchOnly}
              >
                Search sources only
              </Button>
              {canSync ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={syncing}
                  onClick={onSync}
                >
                  Sync rules and vectors
                </Button>
              ) : null}
            </div>
          </form>
        </div>

        {syncMessage ? (
          <div style={{ marginTop: '0.75rem' }}>
            <Alert tone="success" title="Rule index updated">
              {syncMessage}
            </Alert>
          </div>
        ) : null}
      </Card>

      <div aria-live="polite" aria-atomic="false" style={{ marginTop: '1rem' }}>
        {loading ? <Spinner label="Searching tax rules" /> : null}

        {!loading && error ? (
          <Alert tone="danger" title="Search failed">
            {error}
          </Alert>
        ) : null}

        {!loading && result ? (
          <>
            <h2 className="section-title">Results</h2>
            <p className="muted">
              Found {result.evidence.length}{' '}
              {result.evidence.length === 1 ? 'source' : 'sources'} using{' '}
              {result.retrievalMode === 'hybrid_pgvector_fts'
                ? 'vector and text search'
                : 'text search'}
              {result.rulesJawnIncluded ? ' plus rules-jawn' : ''}.
            </p>

            {modeLabel === 'ask' && result.status === 'verified_answer' && answerLines.length > 0 ? (
              <Card title="Cited answer">
                {answerLines.map((line, idx) => (
                  <p key={idx}>{line}</p>
                ))}
                {result.verification ? (
                  <p className="muted">
                    Checked {result.verification.citationCount} citations and{' '}
                    {result.verification.checkedFigures.length} numbers.
                  </p>
                ) : null}
              </Card>
            ) : null}

            {modeLabel === 'ask' && result.status === 'verification_failed' ? (
              <Alert tone="warning" title="Draft answer held back">
                The draft did not pass our citation check. Read the sources below.
              </Alert>
            ) : null}

            {modeLabel === 'ask' && result.status === 'provider_not_configured' ? (
              <Alert tone="info" title="Showing sources only">
                AI answer drafting is off right now. Read the matching sources below.
              </Alert>
            ) : null}

            {result.status === 'no_matching_evidence' && result.evidence.length === 0 ? (
              <Alert tone="info" title="No matching rules">
                Try different words or clear a filter.
              </Alert>
            ) : null}

            {result.symbolicVerification ? (
              <Card title="Rule check summary">
                <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                  <Badge tone="info">{result.symbolicVerification.engine}</Badge>
                  <Badge
                    tone={
                      result.symbolicVerification.z3Status === 'verified'
                        ? 'success'
                        : result.symbolicVerification.z3Status === 'disagreement'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {z3Label(result.symbolicVerification.z3Status)}
                  </Badge>
                </div>
                <p>
                  Rule: <strong>{result.symbolicVerification.ruleId}</strong>
                </p>
                <p>
                  Status: {result.symbolicVerification.status}. Value:{' '}
                  {formatRuleValue(result.symbolicVerification.value)}.
                </p>
                <p>
                  Rules used: {result.symbolicVerification.rulesApplied.join(', ')}.
                </p>
                {result.explanationGate ? (
                  <p>
                    Explanation gate:{' '}
                    {result.explanationGate.allowed ? 'passed' : 'blocked'}
                    {result.explanationGate.reasonCode
                      ? ` (${result.explanationGate.reasonCode})`
                      : ''}
                    .
                  </p>
                ) : null}
              </Card>
            ) : null}

            {result.evidence.length > 0 ? (
              <section aria-label="Matched sources">
                {result.evidence.map((item) => (
                  <Card
                    key={item.sourceKey}
                    as="article"
                    title={`[${item.label}] ${item.title}`}
                  >
                    <div
                      className="row"
                      style={{ gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}
                    >
                      <Badge tone="info">{item.jurisdiction}</Badge>
                      {item.taxYear ? <Badge tone="neutral">{item.taxYear}</Badge> : null}
                      <Badge
                        tone={item.approvalStatus === 'approved' ? 'success' : 'warning'}
                      >
                        {approvalLabel(item.approvalStatus)}
                      </Badge>
                      {item.retrievalSources.map((src) => (
                        <Badge key={src} tone="neutral">
                          {sourceLabel(src)}
                        </Badge>
                      ))}
                    </div>
                    <h3>{item.sectionHeading}</h3>
                    <p>{item.content}</p>
                    <p className="muted">
                      Citation: {item.citation}
                      {item.effectiveFrom ? ` (from ${item.effectiveFrom})` : ''}
                    </p>
                    {item.sourceUrl ? (
                      <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">
                        {`Read ${item.citation}`}
                        <span className="visually-hidden">
                          {` about ${item.title} (opens in a new tab)`}
                        </span>
                      </a>
                    ) : null}
                  </Card>
                ))}
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}
