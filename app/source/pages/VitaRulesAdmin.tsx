import { useEffect, useMemo, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  Select,
  Spinner,
  Textarea,
  useToast,
} from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { hasRole, useAuth } from '../lib/auth';

type RuleType = {
  ruleType: string;
  ruleSet: string;
  label: string;
  authorityFamilies: string[];
  applicabilityFields: string[];
  description: string;
};

type Draft = {
  id: string;
  ruleType: string;
  ruleSet: string;
  jurisdictionCode: string;
  status: string;
  version: number;
  applicability: Record<string, unknown>;
  updatedAt: string;
};

type CatalogResponse = {
  ruleTypes: RuleType[];
  jurisdictionCodes: string[];
  note: string;
};

const DRAFT_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  rejected: 'Sent back',
  published: 'In use',
  retired: 'No longer used',
  superseded: 'Replaced',
};

const emptyGraph = JSON.stringify(
  {
    nodes: [
      { id: 'input', type: 'inputNode' },
      { id: 'output', type: 'outputNode' },
    ],
    edges: [],
  },
  null,
  2,
);

export default function VitaRulesAdmin() {
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const allowed = hasRole(user, ['vita_site_coordinator', 'admin']);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ruleType, setRuleType] = useState('');
  const [jurisdictionCode, setJurisdictionCode] = useState('US');
  const [version, setVersion] = useState('1');
  const [taxYear, setTaxYear] = useState('2026');
  const [effectiveDate, setEffectiveDate] = useState('2026-01-01');
  const [authorityId, setAuthorityId] = useState('');
  const [sourceDigest, setSourceDigest] = useState('');
  const [citation, setCitation] = useState('');
  const [graphText, setGraphText] = useState(emptyGraph);

  const selectedRule = useMemo(
    () => catalog?.ruleTypes.find((item) => item.ruleType === ruleType) ?? null,
    [catalog, ruleType],
  );

  async function load() {
    setLoading(true);
    setError(null);
    setNotConfigured(false);
    try {
      const [catalogResponse, draftResponse] = await Promise.all([
        api.get<CatalogResponse>('/api/admin/rules/catalog'),
        api.get<{ items: Draft[] }>('/api/admin/rules/drafts'),
      ]);
      setCatalog(catalogResponse);
      setDrafts(draftResponse.items);
      setRuleType(
        (current) => current || catalogResponse.ruleTypes[0]?.ruleType || '',
      );
    } catch (err) {
      // The server names its own settings in this message; staff get plain words.
      if ((err as { code?: string }).code === 'RULES_CONTRACT_NOT_CONFIGURED') {
        setNotConfigured(true);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (allowed) void load();
    // The role is the only dependency; load intentionally refreshes both panels together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  if (authLoading) return <Spinner label="Checking access" />;
  if (!allowed) {
    return (
      <Alert tone="warning" title="Administrator access required">
        <p>Only VITA staff can use this workflow. It does not file taxes.</p>
      </Alert>
    );
  }
  if (loading) return <Spinner label="Loading VITA rule administration" />;

  async function saveDraft() {
    let zenGraph: Record<string, unknown>;
    try {
      zenGraph = JSON.parse(graphText) as Record<string, unknown>;
    } catch {
      toast.error('The rule graph must be valid JSON.');
      return;
    }
    setSaving(true);
    try {
      await api.post('/api/admin/rules/drafts', {
        ruleType,
        ruleSet: selectedRule?.ruleSet ?? ruleType,
        scope:
          jurisdictionCode === 'US' ? 'jurisdiction' : 'jurisdiction_program',
        jurisdictionCode,
        version: Number(version),
        representation: 'zen',
        provenance: {
          authorityId,
          sourceDigest,
          citation,
          effectiveDate,
          expirationDate: null,
        },
        applicability: { taxYear: Number(taxYear) },
        dependencies: [],
        payload: { zenGraph },
      });
      toast.success('Draft saved. It is waiting for review.');
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function submitReview(id: string) {
    try {
      await api.post(`/api/admin/rules/drafts/${id}/submit-review`);
      toast.success('Draft submitted for independent review.');
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <>
      <Helmet>
        <title>VITA tax rules: drafts and review</title>
        <meta
          name="description"
          content="Write and review VITA tax rule drafts."
        />
      </Helmet>
      <div className="page-stack">
        <header className="page-header">
          <div>
            <p className="eyebrow">Site coordinator tools</p>
            <h1>VITA tax rules: drafts and review</h1>
            <p className="lede">
              Write a draft of a tax rule. Each draft names its legal source,
              the tax year it covers, and goes to a second person for review
              before it is used.
            </p>
          </div>
        </header>

        {notConfigured ? (
          <Alert tone="info" title="Tax rule drafts are not available here">
            <p>
              This site is not connected to the tax rules service, so drafts
              cannot be read or written. Ask the site administrator to connect
              it.
            </p>
          </Alert>
        ) : null}
        {error ? (
          <Alert tone="danger" title="Tax rules could not be loaded">
            <p>{error}</p>
          </Alert>
        ) : null}
        {catalog ? (
          <Alert tone="info" title="Scope">
            <p>{catalog.note}</p>
          </Alert>
        ) : null}

        {notConfigured || error ? null : (
          <div className="page-grid page-grid-2">
            <Card title="Write a draft">
              <div className="form-grid">
                <Select
                  label="Rule family"
                  value={ruleType}
                  onChange={(event) => setRuleType(event.target.value)}
                  options={(catalog?.ruleTypes ?? []).map((item) => ({
                    value: item.ruleType,
                    label: item.label,
                  }))}
                  required
                />
                <Select
                  label="Jurisdiction"
                  value={jurisdictionCode}
                  onChange={(event) => setJurisdictionCode(event.target.value)}
                  options={(catalog?.jurisdictionCodes ?? []).map((code) => ({
                    value: code,
                    label: code,
                  }))}
                  required
                />
                <Input
                  label="Rule version"
                  type="number"
                  min="1"
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  required
                />
                <Input
                  label="Tax year applicability"
                  type="number"
                  value={taxYear}
                  onChange={(e) => setTaxYear(e.target.value)}
                  required
                />
                <Input
                  label="Effective date"
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  required
                />
                <Input
                  label="Authority ID"
                  value={authorityId}
                  onChange={(e) => setAuthorityId(e.target.value)}
                  hint="Use the reviewed authority record identifier."
                  required
                />
                <Input
                  label="Source digest"
                  value={sourceDigest}
                  onChange={(e) => setSourceDigest(e.target.value)}
                  hint="sha256:<64 lowercase hex characters>"
                  required
                />
                <Input
                  label="Citation or publication"
                  value={citation}
                  onChange={(e) => setCitation(e.target.value)}
                  required
                />
              </div>
              {selectedRule ? (
                <div className="ui-note">
                  <strong>{selectedRule.label}</strong>
                  <p>{selectedRule.description}</p>
                  <p>
                    Applicability: {selectedRule.applicabilityFields.join(', ')}
                  </p>
                </div>
              ) : null}
              <Textarea
                label="Executable rule graph"
                value={graphText}
                onChange={(e) => setGraphText(e.target.value)}
                hint="The eligibility engine checks the graph. The rule is not used until it is reviewed and approved."
                rows={12}
                spellCheck={false}
                aria-label="Executable rule graph JSON"
                required
              />
              <Button onClick={() => void saveDraft()} loading={saving}>
                Save draft
              </Button>
            </Card>

            <Card title="Review queue">
              {drafts.length === 0 ? (
                <p className="muted">
                  No VITA drafts are waiting for review.
                </p>
              ) : (
                <div className="stack-list">
                  {drafts.map((draft) => (
                    <article className="list-row" key={draft.id}>
                      <div>
                        <strong>{draft.ruleType}</strong>
                        <p>
                          {draft.jurisdictionCode} · v{draft.version} · tax year{' '}
                          {String(draft.applicability.taxYear ?? '—')}
                        </p>
                      </div>
                      <div className="list-row-actions">
                        <Badge
                          tone={
                            draft.status === 'in_review' ? 'warning' : 'neutral'
                          }
                        >
                          {DRAFT_STATUS_LABELS[draft.status] ?? draft.status}
                        </Badge>
                        {draft.status === 'draft' ? (
                          <Button
                            variant="secondary"
                            onClick={() => void submitReview(draft.id)}
                          >
                            Send for review
                          </Button>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
