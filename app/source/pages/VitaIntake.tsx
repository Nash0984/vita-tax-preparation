import { useEffect, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Button, Card, Input } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { Link } from '../lib/router';
import { useI18n } from '../lib/i18n';
import {
  EMPTY_ANSWERS,
  FILING_STATUS_OPTIONS,
  INCOME_TYPE_OPTIONS,
  SITUATION_OPTIONS,
  amountFieldsFor,
  documentChecklist,
  toIntakePayload,
  validateStep,
  visibleSteps,
  type AmountField,
  type IncomeType,
  type InterviewAnswers,
  type InterviewStep,
  type Situation,
  type StepErrors,
} from '../../shared/intakeInterview';
import { PREPARED_TAX_YEARS, defaultTaxYear, taxYearNotice } from '../../shared/taxYears';

const STEP_TITLES: Record<InterviewStep, string> = {
  name: 'What is your name?',
  status: 'How will you file?',
  dependents: 'Who else do you support?',
  incomeTypes: 'Where did your money come from this tax year?',
  amounts: 'About how much?',
  situations: 'Did any of these apply to you?',
  review: 'Check your answers',
};

const AMOUNT_LABELS: Record<AmountField, { label: string; hint: string }> = {
  wages: { label: 'Pay from jobs, before tax', hint: 'Add up box 1 of every W-2. Leave blank if you do not know yet.' },
  interest: { label: 'Bank interest and dividends', hint: 'Leave blank if you do not know yet.' },
  otherIncome: {
    label: 'Other income',
    hint: 'Self-employment profit, unemployment, Social Security, pension. Leave blank if you do not know yet.',
  },
};

const labelOf = (options: readonly { value: string; label: string }[], value: string) =>
  options.find((o) => o.value === value)?.label ?? value;

function toggle<T extends string>(list: readonly T[], value: T, on: boolean): T[] {
  return on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value);
}

/** "No income" excludes every other choice, and any other choice clears "No income". */
function nextIncomeTypes(current: readonly IncomeType[], value: IncomeType, on: boolean): IncomeType[] {
  if (value === 'none') return on ? ['none'] : [];
  return toggle<IncomeType>(current.filter((t) => t !== 'none'), value, on);
}

export default function VitaIntake() {
  const { t } = useI18n();
  const [answers, setAnswers] = useState<InterviewAnswers>(EMPTY_ANSWERS);
  const [stepIndex, setStepIndex] = useState(0);
  const [errors, setErrors] = useState<StepErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [savedSessionId, setSavedSessionId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const steps = visibleSteps(answers);
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const taxYear = answers.taxYear || String(defaultTaxYear(new Date()));
  const yearNotice = taxYearNotice(Number(taxYear));

  // Move focus to the new question so keyboard and screen reader users start there.
  useEffect(() => {
    heading.current?.focus();
  }, [step, saved]);

  const set = (patch: Partial<InterviewAnswers>) => setAnswers((current) => ({ ...current, ...patch }));

  function next() {
    const found = validateStep(step, answers);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setStepIndex((i) => i + 1);
  }

  function back() {
    setErrors({});
    setSubmitError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  }

  async function submit() {
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await api.post<{ session?: { id?: string } }>('/api/intake', toIntakePayload(answers));
      setSavedSessionId(res?.session?.id ?? null);
      setSaved(true);
    } catch (err) {
      setSubmitError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (saved) {
    const items = documentChecklist(answers);
    const isDiy = answers.filingMode === 'diy';
    return (
      <>
        <Helmet>
          <title>{t('intakeSavedTitle')} - {t('brandTitle')}</title>
        </Helmet>
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          {t('intakeSavedTitle')}
        </h1>
        <p className="muted">
          {isDiy
            ? t('intakeSavedDiy')
            : t('intakeSavedVita')}
        </p>
        <Card title="What to bring">
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <strong>{item.label}.</strong> <span className="muted">{item.why}</span>
              </li>
            ))}
          </ul>
          <p className="muted">
            This list comes from your answers. Your volunteer may ask for more. Do not upload documents on this page.
          </p>
        </Card>
        {isDiy && savedSessionId ? (
          <p>
            <Link to={`/diy/${savedSessionId}`}>Continue to DIY self-filing</Link>
          </p>
        ) : null}
        <p>
          <Link to="/dashboard">Go to your dashboard</Link>
        </p>
      </>
    );
  }

  const position = `Question ${stepIndex + 1} of ${steps.length}`;
  const isReview = step === 'review';

  return (
    <>
      <Helmet>
        <title>Start your return - VITA Tax Filing</title>
      </Helmet>
      <p className="muted" aria-live="polite">
        {position}
      </p>
      <h1 className="page-title" tabIndex={-1} ref={heading}>
        {STEP_TITLES[step]}
      </h1>
      {stepIndex === 0 ? (
        <p className="muted">
          A trained volunteer will use your answers to prepare your return. Do not enter real information unless a site
          tells you otherwise. You can go back and change any answer.
        </p>
      ) : null}

      {submitError ? (
        <div style={{ marginBottom: '1rem' }}>
          <Alert tone="danger" title="We could not save your answers">
            {submitError} Your answers are still on this page. Try again in a moment.
          </Alert>
        </div>
      ) : null}

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (isReview) void submit();
          else next();
        }}
      >
        <Card>
          {step === 'name' ? (
            <>
              <Input
                label="First name"
                autoComplete="given-name"
                required
                value={answers.firstName}
                error={errors.firstName}
                onChange={(e) => set({ firstName: e.target.value })}
              />
              <Input
                label="Last name"
                autoComplete="family-name"
                required
                value={answers.lastName}
                error={errors.lastName}
                onChange={(e) => set({ lastName: e.target.value })}
              />
            </>
          ) : null}

          {step === 'status' ? (
            <fieldset aria-describedby={errors.filingStatus ? 'status-error' : undefined}>
              <legend>Filing status</legend>
              <p className="muted">Pick the one that fits best. A volunteer can help if you are not sure.</p>
              {FILING_STATUS_OPTIONS.map((option) => (
                <div key={option.value}>
                  <label>
                    <input
                      type="radio"
                      name="filingStatus"
                      value={option.value}
                      checked={answers.filingStatus === option.value}
                      onChange={() => set({ filingStatus: option.value })}
                    />{' '}
                    {option.label}
                  </label>
                </div>
              ))}
              {errors.filingStatus ? (
                <span className="ui-error-text" id="status-error" role="alert">
                  {errors.filingStatus}
                </span>
              ) : null}
            </fieldset>
          ) : null}

          {step === 'status' ? (
            <fieldset style={{ marginTop: '1.25rem' }}>
              <legend>Tax year</legend>
              <p className="muted">The year you earned the money, not the year you file.</p>
              {PREPARED_TAX_YEARS.map((year) => (
                <div key={year}>
                  <label>
                    <input
                      type="radio"
                      name="taxYear"
                      value={year}
                      checked={taxYear === String(year)}
                      onChange={() => set({ taxYear: String(year) })}
                    />{' '}
                    {year}
                  </label>
                </div>
              ))}
              {yearNotice ? <p className="ui-hint">{yearNotice.title}. You can give your answers now.</p> : null}
            </fieldset>
          ) : null}

          {step === 'status' ? (
            <fieldset style={{ marginTop: '1.25rem' }}>
              <legend>How do you want to file?</legend>
              <div>
                <label>
                  <input
                    type="radio"
                    name="filingMode"
                    value="vita"
                    checked={(answers.filingMode ?? 'vita') === 'vita'}
                    onChange={() => set({ filingMode: 'vita' })}
                  />{' '}
                  Prepare with a VITA volunteer
                </label>
              </div>
              <div>
                <label>
                  <input
                    type="radio"
                    name="filingMode"
                    value="diy"
                    checked={answers.filingMode === 'diy'}
                    onChange={() => set({ filingMode: 'diy' })}
                  />{' '}
                  File on my own (DIY)
                </label>
              </div>
            </fieldset>
          ) : null}

          {step === 'dependents' ? (
            <Input
              label="Number of dependents"
              hint="Children or other people you support. Enter 0 if none."
              type="number"
              min={0}
              inputMode="numeric"
              required
              value={answers.dependents}
              error={errors.dependents}
              onChange={(e) => set({ dependents: e.target.value })}
            />
          ) : null}

          {step === 'incomeTypes' ? (
            <fieldset aria-describedby={errors.incomeTypes ? 'income-error' : undefined}>
              <legend>Choose all that apply</legend>
              {INCOME_TYPE_OPTIONS.map((option) => (
                <div key={option.value}>
                  <label>
                    <input
                      type="checkbox"
                      checked={answers.incomeTypes.includes(option.value)}
                      onChange={(e) => {
                        const on = e.target.checked;
                        set({ incomeTypes: nextIncomeTypes(answers.incomeTypes, option.value, on) });
                      }}
                    />{' '}
                    {option.label}
                  </label>
                </div>
              ))}
              {errors.incomeTypes ? (
                <span className="ui-error-text" id="income-error" role="alert">
                  {errors.incomeTypes}
                </span>
              ) : null}
            </fieldset>
          ) : null}

          {step === 'amounts'
            ? amountFieldsFor(answers.incomeTypes).map((field) => (
                <Input
                  key={field}
                  label={AMOUNT_LABELS[field].label}
                  hint={AMOUNT_LABELS[field].hint}
                  inputMode="decimal"
                  autoComplete="off"
                  value={answers[field]}
                  error={errors[field]}
                  onChange={(e) => set({ [field]: e.target.value })}
                />
              ))
            : null}

          {step === 'situations' ? (
            <fieldset>
              <legend>Choose all that apply, or none</legend>
              {SITUATION_OPTIONS.map((option) => (
                <div key={option.value}>
                  <label>
                    <input
                      type="checkbox"
                      checked={answers.situations.includes(option.value)}
                      onChange={(e) =>
                        set({ situations: toggle<Situation>(answers.situations, option.value, e.target.checked) })
                      }
                    />{' '}
                    {option.label}
                  </label>
                </div>
              ))}
            </fieldset>
          ) : null}

          {isReview ? (
            <dl>
              <dt>Name</dt>
              <dd>
                {answers.firstName.trim()} {answers.lastName.trim()}
              </dd>
              <dt>Tax year</dt>
              <dd>{taxYear}</dd>
              <dt>Filing status</dt>
              <dd>{labelOf(FILING_STATUS_OPTIONS, answers.filingStatus)}</dd>
              <dt>Dependents</dt>
              <dd>{answers.dependents.trim()}</dd>
              <dt>Income</dt>
              <dd>{answers.incomeTypes.map((t) => labelOf(INCOME_TYPE_OPTIONS, t)).join('; ')}</dd>
              {amountFieldsFor(answers.incomeTypes).map((field) => (
                <div key={field}>
                  <dt>{AMOUNT_LABELS[field].label}</dt>
                  <dd>{answers[field].trim() === '' ? 'Not given' : `$${answers[field].trim()}`}</dd>
                </div>
              ))}
              <dt>Other situations</dt>
              <dd>
                {answers.situations.length === 0
                  ? 'None'
                  : answers.situations.map((s) => labelOf(SITUATION_OPTIONS, s)).join('; ')}
              </dd>
            </dl>
          ) : null}

          <div className="row" style={{ marginTop: '1.25rem' }}>
            {stepIndex > 0 ? (
              <Button variant="secondary" onClick={back} disabled={submitting}>
                Back
              </Button>
            ) : null}
            {isReview ? (
              <Button type="submit" loading={submitting}>
                Save my answers
              </Button>
            ) : (
              <Button type="submit">Next</Button>
            )}
          </div>
        </Card>
      </form>
    </>
  );
}
