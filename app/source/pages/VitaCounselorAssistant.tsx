import { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Card, Select } from '../components/ui-lite';
import ApprovedAnswerSearch from '../components/ApprovedAnswerSearch';
import RuleNoticeCard from '../components/RuleNoticeCard';
import { ASK_WHEN_UNSURE, COUNSELOR_TOPICS } from '@shared/counselorTopics';
import { ruleNoticeFor } from '@shared/refundedCreditRule';

export default function VitaCounselorAssistant() {
  const [topicId, setTopicId] = useState(COUNSELOR_TOPICS[0]!.id);
  const topic = COUNSELOR_TOPICS.find((t) => t.id === topicId)!;
  const notice = ruleNoticeFor(topic.id);
  return (
    <>
      <Helmet>
        <title>Counselor assistant - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Counselor assistant</h1>
      <p className="muted">
        For volunteers working through a situation the standard interview does not cover. It tells you what to ask
        and what to read. It does not decide for you.
      </p>

      <Card title="Pick the situation">
        <Select
          label="Situation"
          options={COUNSELOR_TOPICS.map((t) => ({ value: t.id, label: t.title }))}
          value={topicId}
          onChange={(e) => setTopicId(e.target.value)}
        />
        <p>{topic.situation}</p>
        {notice ? (
          <Alert tone="info" title="Which returns this covers">
            <p>{notice.appliesNote}</p>
          </Alert>
        ) : null}
        <h2 className="section-title">Ask the taxpayer</h2>
        <ul>
          {topic.askTheTaxpayer.map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
        <h2 className="section-title">Read</h2>
        <ul>
          {topic.references.map((r) => (
            <li key={r.url + r.title}>
              <a href={r.url} target="_blank" rel="noopener noreferrer">
                {r.title}
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
        <Alert tone="warning" title="When to stop">
          <p>{ASK_WHEN_UNSURE}</p>
        </Alert>
      </Card>

      {notice ? <RuleNoticeCard notice={notice} /> : null}

      <Card title="Look up an approved answer">
        <ApprovedAnswerSearch
          label="Search approved answers"
          noMatch="No approved answer matches. Use the references above, or ask the site coordinator."
        />
      </Card>
    </>
  );
}
