import { useId, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Input, Spinner } from './ui-lite';
import { api, errorMessage } from '../lib/api';
import { containsPersonalDetails, PERSONAL_DETAILS_MESSAGE } from '@shared/privacy';
import { HELP_SEARCH_MAX_LENGTH, type HelpQuestion } from '@shared/helpQuestions';

export interface Exchange {
  question: string;
  results: HelpQuestion[] | null;
  error: string | null;
}

/**
 * Asks the approved answer set. It never writes an answer of its own: a match
 * is shown with its source link, and no match says so and sends the volunteer
 * to a person. Questions are not stored or logged by the page.
 */
export default function ApprovedAnswerSearch({
  label,
  noMatch,
}: {
  label: string;
  noMatch: string;
}) {
  const [query, setQuery] = useState('');
  const [log, setLog] = useState<Exchange[]>([]);
  const [loading, setLoading] = useState(false);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const statusId = useId();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) {
      setFieldError('Type a question first.');
      return;
    }
    if (containsPersonalDetails(q)) {
      setFieldError(PERSONAL_DETAILS_MESSAGE);
      return;
    }
    setFieldError(undefined);
    setLoading(true);
    try {
      const data = await api.get<{ results: HelpQuestion[] }>(`/api/vita/search?q=${encodeURIComponent(q)}`);
      setLog((l) => [{ question: q, results: data.results, error: null }, ...l]);
      setQuery('');
    } catch (err) {
      setLog((l) => [{ question: q, results: null, error: errorMessage(err) }, ...l]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <form onSubmit={onSubmit} aria-label={label}>
        <Input
          label={label}
          maxLength={HELP_SEARCH_MAX_LENGTH}
          value={query}
          error={fieldError}
          onChange={(e) => setQuery(e.target.value)}
          hint="Do not type a taxpayer’s name or Social Security number."
        />
        <Button type="submit" disabled={loading}>
          Ask
        </Button>
      </form>
      {loading ? <Spinner label="Looking for an approved answer" /> : null}
      <div id={statusId} aria-live="polite">
        {log.map((x, i) => (
          <Card key={`${i}-${x.question}`} title={x.question}>
            {x.error ? (
              <Alert tone="danger" title="Search is not available right now">
                <p>{x.error}</p>
              </Alert>
            ) : x.results && x.results.length > 0 ? (
              x.results.map((r) => (
                <div key={r.id}>
                  <h3>{r.title}</h3>
                  <p>{r.summary}</p>
                  {r.url ? (
                    <a href={r.url} target="_blank" rel="noopener noreferrer">
                      Source on IRS.gov<span className="visually-hidden">{` for ${r.title} (opens in a new tab)`}</span>
                    </a>
                  ) : (
                    <p className="muted">No IRS link is recorded for this answer.</p>
                  )}
                </div>
              ))
            ) : (
              <Alert tone="info" title="No approved answer found">
                <p>{noMatch}</p>
              </Alert>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
