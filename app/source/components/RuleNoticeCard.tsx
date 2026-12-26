import { Alert, Card } from './ui-lite';
import { needsRecheck, type RuleNotice } from '@shared/refundedCreditRule';

const longDate = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** A dated note on a new rule, with a source for each statement that has one. */
export default function RuleNoticeCard({ notice }: { notice: RuleNotice }) {
  return (
    <Card title="About this new rule">
      <p>Checked against the sources on {longDate(notice.checkedOn)}.</p>
      {needsRecheck(notice, new Date()) ? (
        <Alert tone="warning" title="This note may be out of date">
          <p>
            It was due for a new check by {longDate(notice.recheckOn)}. Open the sources, or ask your site
            coordinator, before you rely on it.
          </p>
        </Alert>
      ) : null}
      {notice.sections.map((section) => (
        <section key={section.title}>
          <h2 className="section-title">{section.title}</h2>
          <ul>
            {section.points.map((point) => (
              <li key={point.text}>
                {point.text}
                {point.source ? (
                  <>
                    {' '}
                    <a href={point.source.url} target="_blank" rel="noopener noreferrer">
                      {point.source.title}
                      <span className="visually-hidden"> (opens in a new tab)</span>
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Card>
  );
}
