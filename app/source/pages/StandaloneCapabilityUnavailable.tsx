import { Helmet } from 'react-helmet-async';
import { Alert, Card } from '../components/ui-lite';

export interface StandaloneCapabilityUnavailableProps {
  title: string;
  summary: string;
  reason: string;
  nextStep?: string;
}

/**
 * Honest boundary for a VITA capability whose server contract is not present
 * in this standalone product yet. This is deliberately not a mock workflow:
 * a missing authority or endpoint must never look like a successful result.
 */
export default function StandaloneCapabilityUnavailable({
  title,
  summary,
  reason,
  nextStep = 'Ask your VITA site coordinator for help.',
}: StandaloneCapabilityUnavailableProps) {
  return (
    <>
      <Helmet>
        <title>{title} - VITA Tax Filing</title>
        <meta name="description" content={summary} />
      </Helmet>
      <div className="page-stack">
        <header className="page-header">
          <p className="eyebrow">Not available yet</p>
          <h1>{title}</h1>
          <p className="lede">{summary}</p>
        </header>
        <Alert tone="warning" title="This feature is not available yet">
          <p>{reason}</p>
          <p>{nextStep}</p>
        </Alert>
        <Card title="Why you are seeing this">
          <p>
            VITA Tax Filing does not show sample data or unchecked answers in
            place of a real feature. This page will work once the feature, its
            access rules, its audit record, and its tests are released.
          </p>
        </Card>
      </div>
    </>
  );
}
