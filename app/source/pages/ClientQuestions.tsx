import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  ELIGIBLE_QUESTION,
  NOT_SURE,
  RECEIVE_QUESTION,
  WORK_QUESTION,
  type ClientQuestionsStatus,
} from '@shared/clientQuestions2026';
import { Alert, Button, Card, Checkbox, Spinner } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { formatCurrency, formatDate } from '../lib/format';
import { Link } from '../lib/router';

type Choice = '' | 'yes' | 'no' | 'not_sure';
type QuestionText = typeof WORK_QUESTION;

function Question({
  name,
  question,
  value,
  error,
  canBeUnsure = true,
  onChange,
  children,
}: {
  name: string;
  question: QuestionText;
  value: Choice;
  error?: string;
  canBeUnsure?: boolean;
  onChange: (next: Choice) => void;
  children?: React.ReactNode;
}) {
  const options: { value: Choice; label: string }[] = [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
    ...(canBeUnsure ? [{ value: 'not_sure' as const, label: 'I am not sure' }] : []),
  ];
  return (
    <Card title={question.title}>
      <fieldset aria-describedby={`${name}-help${error ? ` ${name}-error` : ''}`}>
        <legend>{question.text}</legend>
        {children}
        {options.map((option) => (
          <div key={option.value}>
            <label>
              <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />{' '}
              {option.label}
            </label>
          </div>
        ))}
        {error ? (
          <span className="ui-error-text" id={`${name}-error`} role="alert">
            {error}
          </span>
        ) : null}
      </fieldset>
      <p className="ui-hint" id={`${name}-help`}>
        {question.help} Wording from: {question.source}.
      </p>
    </Card>
  );
}

function GetAdvice() {
  return (
    <Alert tone="warning" title={NOT_SURE.title}>
      <p>{NOT_SURE.text}</p>
      <p>
        <a href={NOT_SURE.link.url} target="_blank" rel="noopener noreferrer">
          {NOT_SURE.link.title}
          <span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      </p>
    </Alert>
  );
}

const MISSING = 'Choose an answer.';

/** The filer or the linked spouse answers here, in their own account. Nothing is prefilled and no saved answer is shown. */
export default function ClientQuestions({ returnId }: { returnId: string }) {
  const [status, setStatus] = useState<ClientQuestionsStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [work, setWork] = useState<Choice>('');
  const [receive, setReceive] = useState<Choice>('');
  const [eligible, setEligible] = useState<Choice>('');
  const [myself, setMyself] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<'work' | 'receive' | 'eligible' | 'myself', string>>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus((await api.get<{ questions: ClientQuestionsStatus | null }>(`/api/returns/${returnId}/client-questions`)).questions);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoaded(true);
    }
  }, [returnId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!loaded) return <Spinner label="Loading the questions" />;
  if (loadError) {
    return (
      <Alert tone="danger" title="We could not load the questions">
        {loadError}
      </Alert>
    );
  }

  const viewer = status?.viewer ?? null;
  const mine = status?.signers.find((signer) => signer.role === viewer);
  const joint = (status?.signers.length ?? 0) > 1;
  const asksCredits = viewer === 'taxpayer' && Boolean(status?.asksAboutRefundedCredits);
  const asksEligible = asksCredits && receive === 'yes';
  const unsure = work === 'not_sure' || (asksEligible && eligible === 'not_sure');

  async function submit() {
    const found: typeof errors = {};
    if (!work) found.work = MISSING;
    if (asksCredits && !receive) found.receive = MISSING;
    if (asksEligible && !eligible) found.eligible = MISSING;
    if (!myself) found.myself = 'Check the box if you answered these yourself.';
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setActionError(null);
    setBusy(true);
    try {
      const response = await api.put<{ questions: ClientQuestionsStatus }>(`/api/returns/${returnId}/client-answers`, {
        citizenOrAuthorizedToWork: work,
        ...(asksCredits ? { receiveFederalPublicBenefit: receive } : {}),
        ...(asksEligible ? { eligibleForFederalPublicBenefit: eligible } : {}),
        answeredByMyself: true,
      });
      setStatus(response.questions);
      // Nothing stays on the screen of a shared computer.
      setWork('');
      setReceive('');
      setEligible('');
      setMyself(false);
      setSaved(true);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>Questions only you can answer - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Questions only you can answer</h1>
      {!status || !viewer ? (
        <Alert tone="info" title="Nothing to answer here">
          These questions are only on 2026 returns, and only the taxpayer and the spouse can answer them.
        </Alert>
      ) : !status.calculated ? (
        <Alert tone="info" title="Not ready yet">
          Your volunteer has to finish the figures first. Come back after that.
        </Alert>
      ) : saved ? (
        <Alert tone="success" title="Your answers are saved">
          <p>If something was wrong, open this page again and answer again. After a change, the return is reviewed and signed again.</p>
        </Alert>
      ) : (
        <>
          <p>
            The 2026 tax forms ask {asksCredits ? 'these questions' : 'this question'}. Answer for yourself. A volunteer must not answer for you or
            tell you what to choose.
          </p>
          <p className="muted">
            Your answers are stored encrypted. Volunteers see that you answered and the refund that results. They do not see the answers. Do not
            upload or show immigration papers for this page.
          </p>
          {mine?.answeredAt ? (
            <Alert tone="info" title={`You answered on ${formatDate(mine.answeredAt)}`}>
              Your earlier answers are not shown. Answer again only to change them. The return is then reviewed and signed again.
            </Alert>
          ) : null}
          {actionError ? (
            <Alert tone="danger" title="Your answers were not saved">
              {actionError}
            </Alert>
          ) : null}

          <form
            noValidate
            aria-label="Questions only you can answer"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Question name="work" question={WORK_QUESTION} value={work} error={errors.work} onChange={setWork}>
              {joint ? <p>Answer for yourself only. Your spouse answers in their own account.</p> : null}
            </Question>

            {asksCredits ? (
              <>
                <Alert tone="warning" title="Schedule 3-A is still an IRS draft">
                  <p>
                    {formatCurrency(status.refundedPart)} of your credits is left after they bring your tax to zero. A new federal rule decides who can
                    be paid that part. The form and its instructions can still change, and lawsuits ask a court to stop the rule.
                  </p>
                </Alert>
                <Question name="receive" question={RECEIVE_QUESTION} value={receive} error={errors.receive} canBeUnsure={false} onChange={setReceive} />
              </>
            ) : null}
            {asksEligible ? (
              <Question name="eligible" question={ELIGIBLE_QUESTION} value={eligible} error={errors.eligible} onChange={setEligible} />
            ) : null}

            {unsure ? (
              <GetAdvice />
            ) : (
              <Card title="Save">
                <Checkbox label="I answered these questions myself." checked={myself} error={errors.myself} onChange={(e) => setMyself(e.target.checked)} />
                <p className="muted">You sign the whole return later, under penalties of perjury. This is not that signature.</p>
                <Button type="submit" loading={busy}>
                  Save my answers
                </Button>
              </Card>
            )}
          </form>
        </>
      )}
      <p>
        <Link to="/dashboard">Go to your dashboard</Link>
      </p>
    </>
  );
}
