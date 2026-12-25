/**
 * ConsentToDisclose: the taxpayer's IRC 7216 consent to let the preparer
 * share (disclose) tax return information with a named recipient
 * (26 CFR 301.7216-3; Rev. Proc. 2013-14). A separate document from the
 * consent to use, as 301.7216-3(c)(1) requires.
 *
 * This file also holds the form both consent screens use and the list of past
 * consents on it. The shared words and checks are in ConsentToUse.tsx.
 *
 * Data handled: the taxpayer's typed name and the consent details they enter.
 * Access: taxpayer role; the server accepts only the taxpayer who owns the
 * return.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  Select,
  Spinner,
  Textarea,
} from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { useRouter } from '../lib/router';
import {
  ErrorSummary,
  isActive,
  localIsoDate,
  LanguageChoice,
  pastConsentRows,
  RequiredStatements,
  consentCopyText,
  signedConsentRows,
  EMPTY_FIELDS,
  formatDate,
  FORM_TEXT,
  requestBody,
  startLanguage,
  TIGTA_STATEMENT,
  usePastConsents,
  useRevokeConsent,
  validateConsentFields,
  type ConsentFields,
  type ConsentKind,
  type ConsentLanguage,
  type ConsentWording,
  type DetailLabels,
  type FieldName,
  type FormErrors,
  type ReturnChoice,
  type SignedConsent,
} from './ConsentToUse';

const NAME_MAX = 200;
const TEXT_MAX = 2000;

const DISCLOSE_WORDING: Record<ConsentLanguage, ConsentWording> = {
  en: {
    pageTitle: 'Consent to share your tax information',
    intro: [
      'This form asks if your tax preparer may share your tax information with someone else.',
      'You do not have to sign it. If you say no, we will still prepare and file your tax return.',
    ],
    required: [
      'Federal law requires this consent form be provided to you. Unless authorized by law, we cannot disclose your tax return information to third parties for purposes other than the preparation and filing of your tax return without your consent. If you consent to the disclosure of your tax return information, Federal law may not protect your tax return information from further use or distribution.',
      'You are not required to complete this form to engage our tax return preparation services. If we obtain your signature on this form by conditioning our tax return preparation services on your consent, your consent will not be valid. If you agree to the disclosure of your tax return information, your consent is valid for the amount of time that you specify. If you do not specify the duration of your consent, your consent is valid for one year from the date of signature.',
    ],
    notes: [
      'You can ask us to share less of your tax information. Write only what you want shared in the box below.',
    ],
    purposeLabel: 'Why will your tax preparer share your information?',
    purposeHint:
      'For example: so the county can check if you may get food help.',
    informationLabel: 'What tax information will they share?',
    informationHint:
      'For example: your income and how many people live with you.',
  },
  es: {
    pageTitle: 'Consentimiento para compartir su información de impuestos',
    intro: [
      'Este formulario pregunta si su preparador de impuestos puede compartir su información de impuestos con otra persona.',
      'No tiene que firmarlo. Si dice que no, igual prepararemos y presentaremos su declaración de impuestos.',
    ],
    required: [
      'La ley Federal requiere que le proporcionemos este formulario de consentimiento. A menos que la ley lo autorice, no podemos divulgar sin su consentimiento la información de su declaración de impuestos a terceros para propósitos diferentes a la preparación y presentación de su declaración de impuestos. Si usted da su consentimiento para la divulgación de la información de su declaración de impuestos, la ley Federal tal vez no pueda proteger la información de su declaración de impuestos de uso adicional o distribución.',
      'No se le requiere completar este formulario para recibir nuestros servicios de preparación de declaraciones de impuestos. Si obtenemos su firma en este formulario condicionando nuestros servicios de preparación de impuestos a su consentimiento, su consentimiento no será válido. Si está de acuerdo con la divulgación de la información de su declaración de impuestos, su consentimiento es válido por la cantidad de tiempo que usted especifique. Si no especifica la duración de su consentimiento, su consentimiento es válido por un año a partir de la fecha de su firma.',
    ],
    notes: [
      'Puede pedirnos que compartamos menos de su información de impuestos. Escriba solo lo que quiere compartir en la casilla de abajo.',
    ],
    purposeLabel:
      '¿Por qué compartirá su información su preparador de impuestos?',
    purposeHint:
      'Por ejemplo: para que el condado vea si puede recibir ayuda con alimentos.',
    informationLabel: '¿Qué información de impuestos compartirán?',
    informationHint:
      'Por ejemplo: su ingreso y cuántas personas viven con usted.',
  },
};

function saveCopy(fileText: string, consentId: string): void {
  const url = URL.createObjectURL(new Blob([fileText], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `consent-${consentId}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

function SignedCopy({
  consent,
  wording,
  lang,
  labels,
  onRevoked,
}: {
  consent: SignedConsent;
  wording: ConsentWording;
  lang: ConsentLanguage;
  labels: DetailLabels;
  onRevoked: (consent: SignedConsent) => void;
}) {
  const text = FORM_TEXT[lang];
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { revoke, revokingId, revokeError } = useRevokeConsent();
  useEffect(() => headingRef.current?.focus(), [consent.revokedAt]);

  return (
    <>
      <h2 className="section-title" ref={headingRef} tabIndex={-1}>
        {consent.revokedAt ? text.revokedTitle : text.copyTitle}
      </h2>
      {consent.revokedAt ? (
        <Alert tone="info" title={text.revokedTitle}>
          {text.revokedBody}
        </Alert>
      ) : (
        <p>{text.copyIntro}</p>
      )}
      <RequiredStatements wording={wording} lang={lang} />
      <Card title={text.detailsHeading}>
        <dl>
          {signedConsentRows(consent, lang, labels).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">{consent.formVersion}</p>
      </Card>
      {revokeError ? (
        <Alert tone="danger" title={text.revokeErrorTitle}>
          {revokeError}
        </Alert>
      ) : null}
      <div className="row no-print">
        <Button onClick={() => window.print()}>{text.print}</Button>
        <Button
          variant="secondary"
          onClick={() =>
            saveCopy(
              consentCopyText(consent, wording, lang, labels),
              consent.id,
            )
          }
        >
          {text.save}
        </Button>
        {consent.revokedAt ? null : (
          <Button
            variant="secondary"
            loading={revokingId === consent.id}
            onClick={() => revoke(consent.id).then((c) => c && onRevoked(c))}
          >
            {text.revoke}
          </Button>
        )}
      </div>
    </>
  );
}

function focusById(id: string): void {
  document.getElementById(id)?.focus();
}

/**
 * The consents of this kind the taxpayer signed on the chosen return, with a
 * button to take back each active one. Shows nothing when there are none.
 */
function PastConsents({
  returnId,
  kind,
  lang,
  labels,
}: {
  returnId: string;
  kind: ConsentKind;
  lang: ConsentLanguage;
  labels: DetailLabels;
}) {
  const text = FORM_TEXT[lang];
  const past = usePastConsents(returnId, kind);
  if (past.loadError) {
    return (
      <Alert tone="danger" title={text.pastLoadErrorTitle}>
        {past.loadError}
      </Alert>
    );
  }
  if (past.consents.length === 0) return null;
  return (
    <Card title={text.pastTitle}>
      {past.revokeError ? (
        <Alert tone="danger" title={text.revokeErrorTitle}>
          {past.revokeError}
        </Alert>
      ) : null}
      <ul>
        {past.consents.map((consent) => (
          <li key={consent.id}>
            <h3 id={`past-${consent.id}`} tabIndex={-1}>
              {`${text.signedOn} ${formatDate(consent.signedAt, lang)}`}
            </h3>
            <dl>
              {pastConsentRows(consent, lang, labels).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {isActive(consent) ? (
              <Button
                variant="secondary"
                aria-describedby={`past-${consent.id}`}
                loading={past.revokingId === consent.id}
                // The button goes away after a revoke; focus stays on this
                // consent's heading.
                onClick={() =>
                  past
                    .revoke(consent.id)
                    .then(() => focusById(`past-${consent.id}`))
                }
              >
                {text.revoke}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function useTaxpayerReturns() {
  const [returns, setReturns] = useState<ReturnChoice[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await api.get<{ returns: ReturnChoice[] }>('/api/returns');
        if (active) setReturns(data.returns ?? []);
      } catch (err) {
        if (!active) return;
        setReturns([]);
        setLoadError(errorMessage(err));
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  return { returns, loadError };
}

/** The consent form used by both ConsentToUse and ConsentToDisclose. */
export function TaxpayerConsentForm({
  kind,
  wording,
}: {
  kind: ConsentKind;
  wording: Record<ConsentLanguage, ConsentWording>;
}) {
  const { navigate } = useRouter();
  const [lang, setLang] = useState<ConsentLanguage>(startLanguage);
  const { returns, loadError } = useTaxpayerReturns();
  const [fields, setFields] = useState<ConsentFields>(EMPTY_FIELDS);
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [signed, setSigned] = useState<SignedConsent | null>(null);
  const [declined, setDeclined] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const declinedRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (declined) declinedRef.current?.focus();
  }, [declined]);
  const text = FORM_TEXT[lang];
  const words = wording[lang];
  const fieldIds: Record<FieldName, string> = {
    returnId: `${kind}-return`,
    preparerName: `${kind}-preparer`,
    recipientName: `${kind}-recipient`,
    purpose: `${kind}-purpose`,
    informationCovered: `${kind}-information`,
    expiresOn: `${kind}-ends`,
    agreed: `${kind}-agreed`,
    signedName: `${kind}-name`,
  };
  const labels = {
    preparer: text.preparerLabel,
    recipient: text.recipientLabel,
    purpose: words.purposeLabel,
    information: words.informationLabel,
  };

  useEffect(() => {
    if (returns?.length === 1) {
      setFields((prev) => ({ ...prev, returnId: String(returns[0].id) }));
    }
  }, [returns]);

  function set<K extends keyof ConsentFields>(key: K, value: ConsentFields[K]) {
    setFields((prev) => ({ ...prev, [key]: value }));
  }

  async function submit() {
    const found = validateConsentFields(kind, fields, lang);
    setErrors(found);
    setAttempt((count) => count + 1);
    if (Object.keys(found).length > 0) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      const path =
        kind === 'use' ? '/api/consent/use' : '/api/consent/disclose';
      const data = await api.post<{ consent: SignedConsent }>(
        path,
        requestBody(kind, fields),
      );
      setSigned(data.consent);
    } catch (err) {
      setSubmitError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const page = (body: ReactNode) => (
    <div lang={lang}>
      <Helmet>
        <title>{`${words.pageTitle} - VITA Tax Filing`}</title>
      </Helmet>
      <h1 className="page-title">{words.pageTitle}</h1>
      <LanguageChoice lang={lang} onChange={setLang} />
      {body}
    </div>
  );

  if (signed) {
    return page(
      <SignedCopy
        consent={signed}
        wording={words}
        lang={lang}
        labels={labels}
        onRevoked={setSigned}
      />,
    );
  }
  if (declined) {
    return page(
      <Alert tone="info">
        <h2 className="section-title" ref={declinedRef} tabIndex={-1}>
          {text.declinedTitle}
        </h2>
        <p>{text.declinedBody}</p>
        <Button onClick={() => navigate('/dashboard')}>{text.backHome}</Button>
      </Alert>,
    );
  }
  if (!returns) return page(<Spinner label={text.loading} />);
  if (loadError) {
    return page(
      <Alert tone="danger" title={text.loadErrorTitle}>
        {loadError}
      </Alert>,
    );
  }
  if (returns.length === 0) {
    return page(<Alert tone="info" title={text.noReturns} />);
  }

  return page(
    <>
      {words.intro.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <RequiredStatements wording={words} lang={lang} />
      <PastConsents
        key={fields.returnId}
        returnId={fields.returnId}
        kind={kind}
        lang={lang}
        labels={labels}
      />
      <ErrorSummary
        errors={errors}
        lang={lang}
        fieldIds={fieldIds}
        attempt={attempt}
      />
      {submitError ? (
        <Alert tone="danger" title={text.submitErrorTitle}>
          {submitError}
        </Alert>
      ) : null}
      <Card title={text.detailsHeading}>
        <p className="muted">{text.requiredNote}</p>
        <Select
          id={fieldIds.returnId}
          label={text.returnLabel}
          required
          placeholder={text.returnPlaceholder}
          options={returns.map((r) => ({
            value: String(r.id),
            label: text.returnOption(r.taxYear),
          }))}
          value={fields.returnId}
          error={errors.returnId}
          onChange={(e) => set('returnId', e.target.value)}
        />
        <Input
          id={fieldIds.preparerName}
          label={text.preparerLabel}
          required
          value={fields.preparerName}
          error={errors.preparerName}
          maxLength={NAME_MAX}
          onChange={(e) => set('preparerName', e.target.value)}
        />
        {kind === 'disclosure' ? (
          <Input
            id={fieldIds.recipientName}
            label={text.recipientLabel}
            hint={text.recipientHint}
            required
            value={fields.recipientName}
            error={errors.recipientName}
            maxLength={NAME_MAX}
            onChange={(e) => set('recipientName', e.target.value)}
          />
        ) : null}
        <Textarea
          id={fieldIds.purpose}
          label={words.purposeLabel}
          hint={words.purposeHint}
          required
          value={fields.purpose}
          error={errors.purpose}
          maxLength={TEXT_MAX}
          onChange={(e) => set('purpose', e.target.value)}
        />
        <Textarea
          id={fieldIds.informationCovered}
          label={words.informationLabel}
          hint={words.informationHint}
          required
          value={fields.informationCovered}
          error={errors.informationCovered}
          maxLength={TEXT_MAX}
          onChange={(e) => set('informationCovered', e.target.value)}
        />
        <Input
          id={fieldIds.expiresOn}
          type="date"
          label={text.endLabel}
          hint={text.endHint}
          min={localIsoDate(1)}
          value={fields.expiresOn}
          error={errors.expiresOn}
          onChange={(e) => set('expiresOn', e.target.value)}
        />
      </Card>
      <Card title={text.signHeading}>
        <Checkbox
          id={fieldIds.agreed}
          label={
            <>
              {text.agreeLabel}
              <span className="ui-required" aria-hidden="true">
                {' '}
                *
              </span>
            </>
          }
          aria-required="true"
          checked={fields.agreed}
          error={errors.agreed}
          onChange={(e) => set('agreed', e.target.checked)}
        />
        <Input
          id={fieldIds.signedName}
          label={text.nameLabel}
          hint={text.nameHint}
          required
          value={fields.signedName}
          error={errors.signedName}
          maxLength={NAME_MAX}
          autoComplete="off"
          onChange={(e) => set('signedName', e.target.value)}
        />
        <div style={{ marginTop: '1.25rem' }} className="row">
          <Button onClick={submit} loading={submitting}>
            {text.sign}
          </Button>
          <Button variant="secondary" onClick={() => setDeclined(true)}>
            {text.decline}
          </Button>
        </div>
      </Card>
    </>,
  );
}

export default function ConsentToDisclose() {
  return <TaxpayerConsentForm kind="disclosure" wording={DISCLOSE_WORDING} />;
}
