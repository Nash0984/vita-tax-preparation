import { containsPersonalDetails, PERSONAL_DETAILS_MESSAGE } from '@shared/privacy';
import { useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Button, Card, Input, Spinner } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import {
  COMMON_QUESTIONS,
  HELP_SEARCH_MAX_LENGTH,
  type HelpQuestion,
} from '@shared/helpQuestions';

interface SearchResponse {
  results: HelpQuestion[];
}

export default function VitaKnowledgeBase() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<HelpQuestion[] | null>(null);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);

  async function onSearch(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) {
      setQueryError('Type a question to search.');
      return;
    }
    if (containsPersonalDetails(q)) {
      setQueryError(PERSONAL_DETAILS_MESSAGE);
      return;
    }
    setQueryError(null);
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const data = await api.get<SearchResponse>(
        `/api/vita/search?q=${encodeURIComponent(q)}`,
      );
      setResults(data.results);
    } catch (err) {
      setError(errorMessage(err));
      setResults([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>Help: common questions - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Help: common questions</h1>
      <p className="muted">
        Search the common tax questions below.
      </p>

      <Card title="Search common questions">
        <form
          onSubmit={onSearch}
          noValidate
          className="row"
          style={{ alignItems: 'flex-end' }}
        >
          <div style={{ flex: 1, minWidth: 220 }}>
            <Input
              label="What do you need help with?"
              value={query}
              maxLength={HELP_SEARCH_MAX_LENGTH}
              required
              error={queryError ?? undefined}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="For example: what to bring"
            />
          </div>
          <Button type="submit" loading={loading}>
            Search common questions
          </Button>
        </form>
      </Card>

      {loading ? <Spinner label="Searching" /> : null}

      {!loading && error ? (
        <Alert tone="danger" title="Search is not available right now">
          {error} You can still read the common questions below.
        </Alert>
      ) : null}

      {!loading && searched && results && results.length === 0 && !error ? (
        <Alert tone="info" title="No matches found">
          We could not find an answer for that. Try different words, or ask a
          VITA volunteer.
        </Alert>
      ) : null}

      {!loading && results && results.length > 0 ? (
        <>
          <h2 className="section-title">Results</h2>
          <p role="status">
            {results.length === 1
              ? '1 answer found.'
              : `${results.length} answers found.`}
          </p>
          {results.map((a) => (
            <Card key={a.id} title={a.title}>
              <p>{a.summary}</p>
              {a.url ? (
                <a href={a.url} target="_blank" rel="noopener noreferrer">
                  Read more on IRS.gov
                  <span className="visually-hidden">
                    {` about ${a.title} (opens in a new tab)`}
                  </span>
                </a>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}

      <h2 className="section-title">Common questions</h2>
      {COMMON_QUESTIONS.map((a) => (
        <Card key={a.id} title={a.title}>
          <p>{a.summary}</p>
          {a.url ? (
            <a href={a.url} target="_blank" rel="noopener noreferrer">
              Read more on IRS.gov
              <span className="visually-hidden">
                {` about ${a.title} (opens in a new tab)`}
              </span>
            </a>
          ) : null}
        </Card>
      ))}
    </>
  );
}
