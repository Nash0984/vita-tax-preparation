import { useEffect, useState } from 'react';
import type { ClientQuestionsStatus } from '@shared/clientQuestions2026';
import { Alert, Badge, Card } from './ui-lite';
import { api, errorMessage } from '../lib/api';
import { formatDate } from '../lib/format';

const WHO = { taxpayer: 'Taxpayer', spouse: 'Spouse' } as const;

/** Staff view of the 2026 questions only the client answers: who has answered and when, never what. */
export default function ClientQuestionsCard({ returnId, refreshKey }: { returnId: string; refreshKey?: unknown }) {
  const [status, setStatus] = useState<ClientQuestionsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<{ questions: ClientQuestionsStatus | null }>(`/api/returns/${returnId}/client-questions`)
      .then((data) => {
        if (!active) return;
        setStatus(data.questions);
        setError(null);
      })
      .catch((cause) => active && setError(errorMessage(cause)));
    return () => {
      active = false;
    };
  }, [returnId, refreshKey]);

  if (error) {
    return (
      <Alert tone="warning" title="We could not check the client's questions">
        {error}
      </Alert>
    );
  }
  if (!status) return null;
  return (
    <Card title="Questions only the client can answer">
      <p>
        The 2026 Form 1040 asks about citizenship and permission to work.
        {status.asksAboutRefundedCredits ? ' Schedule 3-A, an IRS draft, asks about the part of the credits that would be paid out.' : ''} The
        taxpayer{status.signers.length > 1 ? ' and the spouse each answer' : ' answers'} in their own account.
      </p>
      <ul>
        {status.signers.map((signer) => (
          <li key={signer.role}>
            {WHO[signer.role]}:{' '}
            {signer.answeredAt ? (
              <>
                <Badge tone="success">Answered</Badge> {formatDate(signer.answeredAt)}
              </>
            ) : (
              <Badge tone="warning">{signer.accountLinked ? 'Not answered yet' : 'No account linked yet'}</Badge>
            )}
          </li>
        ))}
      </ul>
      <p className="muted">
        Do not answer for the client, tell them what to choose, or ask what they chose. If they are not sure, they should talk to an immigration
        lawyer or an accredited representative before the return goes on. Your site's document checks are a separate step.
      </p>
    </Card>
  );
}
