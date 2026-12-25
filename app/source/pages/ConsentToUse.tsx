/**
 * ConsentToUse: the taxpayer's IRC 7216 consent to let the preparer use tax
 * return information for a purpose other than preparing and filing the
 * return (26 CFR 301.7216-3; Rev. Proc. 2013-14).
 *
 * This file holds the words and checks both consent screens share; the form
 * itself is in ConsentToDisclose.tsx. The two files import each other only
 * inside functions, so the import cycle is safe at load time.
 *
 * Rules the screen follows:
 * - The taxpayer may say no. Saying no never stops tax help (301.7216-3(a)(1)).
 * - Nothing is checked or filled in for the taxpayer; the taxpayer types their
 *   own name to sign (Rev. Proc. 2013-14 sections 5.04(2) and 6.02(b)).
 * - The Rev. Proc. 2013-14 section 5.04(1) statements appear word for word.
 * - After signing, the taxpayer sees the full signed consent with print and
 *   save buttons (301.7216-3(c)(3)) and can revoke it.
 * - Once a return is chosen, the screen lists the consents of this kind the
 *   taxpayer signed on it before (GET /api/consent), so a past consent can
 *   be revoked too. The list itself is PastConsents in ConsentToDisclose.tsx.
 *
 * Data handled: the taxpayer's typed name and the consent details they enter.
 * Access: taxpayer role; the server accepts only the taxpayer who owns the
 * return.
 */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card } from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { TaxpayerConsentForm } from './ConsentToDisclose';

export type ConsentLanguage = 'en' | 'es';
export type ConsentKind = 'use' | 'disclosure';

/** Wording that differs between the consent to use and the consent to share. */
export interface ConsentWording {
  pageTitle: string;
  intro: string[];
  /** Rev. Proc. 2013-14 section 5.04(1) statements, word for word. */
  required: string[];
  /** Extra plain-language notes, such as the right to share less. */
  notes: string[];
  purposeLabel: string;
  purposeHint: string;
  informationLabel: string;
  informationHint: string;
}

/** Rev. Proc. 2013-14 section 5.04(1)(d): required in every consent. */
export const TIGTA_STATEMENT: Record<ConsentLanguage, string> = {
  en: 'If you believe your tax return information has been disclosed or used improperly in a manner unauthorized by law or without your permission, you may contact the Treasury Inspector General for Tax Administration (TIGTA) by telephone at 1-800-366-4484, or by email at complaints@tigta.treas.gov.',
  es: 'Si usted cree que la información de su declaración de impuestos ha sido divulgada o utilizada indebidamente de una manera no autorizada por la ley, o sin su permiso, puede comunicarse con el Inspector General del Tesoro para la Administración Tributaria (TIGTA, por sus siglas en inglés) por teléfono al 1-800-366-4484, o por correo electrónico a complaints@tigta.treas.gov.',
};

const USE_WORDING: Record<ConsentLanguage, ConsentWording> = {
  en: {
    pageTitle: 'Consent to use your tax information',
    intro: [
      'This form asks if your tax preparer may use your tax information for one more purpose.',
      'You do not have to sign it. If you say no, we will still prepare and file your tax return.',
    ],
    required: [
      'Federal law requires this consent form be provided to you. Unless authorized by law, we cannot use your tax return information for purposes other than the preparation and filing of your tax return without your consent.',
      'You are not required to complete this form to engage our tax return preparation services. If we obtain your signature on this form by conditioning our tax return preparation services on your consent, your consent will not be valid. Your consent is valid for the amount of time that you specify. If you do not specify the duration of your consent, your consent is valid for one year from the date of signature.',
    ],
    notes: [],
    purposeLabel: 'How will your tax preparer use your information?',
    purposeHint: 'For example: to see if you may get other benefits.',
    informationLabel: 'What tax information will they use?',
    informationHint:
      'For example: your income and how many people live with you.',
  },
  es: {
    pageTitle: 'Consentimiento para usar su información de impuestos',
    intro: [
      'Este formulario pregunta si su preparador de impuestos puede usar su información de impuestos para un propósito más.',
      'No tiene que firmarlo. Si dice que no, igual prepararemos y presentaremos su declaración de impuestos.',
    ],
    required: [
      'La ley Federal requiere que le proporcionemos este formulario de consentimiento. A menos que la ley lo autorice, no podemos usar la información de su declaración de impuestos para propósitos diferentes a la preparación y presentación de su declaración de impuestos sin su consentimiento.',
      'No se le requiere completar este formulario para recibir nuestros servicios de preparación de declaraciones de impuestos. Si obtenemos su firma en este formulario condicionando nuestros servicios de preparación de impuestos a su consentimiento, su consentimiento no será válido. Su consentimiento es válido por la cantidad de tiempo que usted especifique. Si no especifica la duración de su consentimiento, su consentimiento es válido por un año a partir de la fecha de su firma.',
    ],
    notes: [],
    purposeLabel: '¿Cómo usará su información su preparador de impuestos?',
    purposeHint: 'Por ejemplo: para ver si puede recibir otros beneficios.',
    informationLabel: '¿Qué información de impuestos usarán?',
    informationHint:
      'Por ejemplo: su ingreso y cuántas personas viven con usted.',
  },
};

/** Words the form shares across both consents. */
export const FORM_TEXT = {
  en: {
    language: 'Language',
    requiredNote: 'You must fill in the fields marked with *.',
    requiredHeading: 'What federal law says',
    detailsHeading: 'What you agree to',
    signHeading: 'Sign or say no',
    returnLabel: 'Tax return',
    returnPlaceholder: 'Choose a tax return',
    returnOption: (year?: number) =>
      year ? `${year} tax return` : 'Tax return',
    preparerLabel: 'Name of your tax preparer or VITA site',
    recipientLabel: 'Who will get your information?',
    recipientHint: 'Write the name of the person, office or company.',
    endLabel: 'End date (optional)',
    endHint:
      'If you leave this blank, your consent ends one year after you sign.',
    agreeLabel: 'I have read this form. I agree to what it says.',
    nameLabel: 'Type your full name to sign',
    nameHint: 'Typing your name counts as your signature.',
    sign: 'Sign',
    decline: 'No, I do not agree',
    declinedTitle: 'You said no',
    declinedBody:
      'We did not use or share anything. We will still prepare and file your tax return.',
    backHome: 'Go to my taxes',
    errorTitle: 'Fix these items to sign',
    submitErrorTitle: 'We could not save your consent',
    loading: 'Loading your tax returns',
    noReturns: 'You have no tax return yet. Start a return first.',
    loadErrorTitle: 'We could not load your tax returns',
    copyTitle: 'Your signed consent',
    copyIntro: 'Keep this copy. You can print it or save it now.',
    signedBy: 'Signed by',
    signedOn: 'Signed on',
    endsOn: 'Ends on',
    print: 'Print',
    save: 'Save a copy',
    revoke: 'Take back this consent',
    revokedTitle: 'You took back this consent',
    revokedBody:
      'Your tax preparer may no longer use or share your information for this purpose.',
    revokeErrorTitle: 'We could not take back your consent',
    pastTitle: 'Consents you signed before',
    pastLoadErrorTitle: 'We could not load your past consents',
    status: 'Status',
    statusActive: 'Active',
    statusEnded: 'Ended',
    statusRevoked: (date: string) => `Taken back on ${date}`,
    errors: {
      returnId: 'Choose a tax return.',
      preparerName: 'Enter the name of your tax preparer or VITA site.',
      recipientName: 'Enter who will get your information.',
      purpose: 'Tell us how they will use your information.',
      informationCovered: 'Tell us what tax information this covers.',
      expiresOn: 'Choose an end date after today.',
      agreed: 'Check the box to agree before you sign.',
      signedName: 'Type your full name to sign.',
    },
  },
  es: {
    language: 'Idioma',
    requiredNote: 'Debe llenar los campos marcados con *.',
    requiredHeading: 'Lo que dice la ley federal',
    detailsHeading: 'Lo que usted acepta',
    signHeading: 'Firme o diga que no',
    returnLabel: 'Declaración de impuestos',
    returnPlaceholder: 'Elija una declaración de impuestos',
    returnOption: (year?: number) =>
      year ? `Declaración de impuestos de ${year}` : 'Declaración de impuestos',
    preparerLabel: 'Nombre de su preparador de impuestos o sitio de VITA',
    recipientLabel: '¿Quién recibirá su información?',
    recipientHint: 'Escriba el nombre de la persona, oficina o empresa.',
    endLabel: 'Fecha final (opcional)',
    endHint:
      'Si lo deja en blanco, su consentimiento termina un año después de que firme.',
    agreeLabel: 'Leí este formulario. Acepto lo que dice.',
    nameLabel: 'Escriba su nombre completo para firmar',
    nameHint: 'Escribir su nombre cuenta como su firma.',
    sign: 'Firmar',
    decline: 'No, no estoy de acuerdo',
    declinedTitle: 'Usted dijo que no',
    declinedBody:
      'No usamos ni compartimos nada. Igual prepararemos y presentaremos su declaración de impuestos.',
    backHome: 'Ir a mis impuestos',
    errorTitle: 'Corrija estos puntos para firmar',
    submitErrorTitle: 'No pudimos guardar su consentimiento',
    loadErrorTitle: 'No pudimos cargar sus declaraciones de impuestos',
    loading: 'Cargando sus declaraciones de impuestos',
    noReturns:
      'Todavía no tiene una declaración de impuestos. Primero comience una.',
    copyTitle: 'Su consentimiento firmado',
    copyIntro: 'Guarde esta copia. Puede imprimirla o guardarla ahora.',
    signedBy: 'Firmado por',
    signedOn: 'Firmado el',
    endsOn: 'Termina el',
    print: 'Imprimir',
    save: 'Guardar una copia',
    revoke: 'Retirar este consentimiento',
    revokedTitle: 'Usted retiró este consentimiento',
    revokedBody:
      'Su preparador de impuestos ya no puede usar ni compartir su información para este propósito.',
    revokeErrorTitle: 'No pudimos retirar su consentimiento',
    pastTitle: 'Consentimientos que firmó antes',
    pastLoadErrorTitle: 'No pudimos cargar sus consentimientos anteriores',
    status: 'Estado',
    statusActive: 'Activo',
    statusEnded: 'Terminó',
    statusRevoked: (date: string) => `Retirado el ${date}`,
    errors: {
      returnId: 'Elija una declaración de impuestos.',
      preparerName:
        'Escriba el nombre de su preparador de impuestos o sitio de VITA.',
      recipientName: 'Escriba quién recibirá su información.',
      purpose: 'Díganos cómo usarán su información.',
      informationCovered: 'Díganos qué información de impuestos incluye.',
      expiresOn: 'Elija una fecha final después de hoy.',
      agreed: 'Marque la casilla para aceptar antes de firmar.',
      signedName: 'Escriba su nombre completo para firmar.',
    },
  },
} as const;

export type FieldName = keyof (typeof FORM_TEXT)['en']['errors'];
export type FormErrors = Partial<Record<FieldName, string>>;

export interface ConsentFields {
  returnId: string;
  preparerName: string;
  recipientName: string;
  purpose: string;
  informationCovered: string;
  expiresOn: string;
  agreed: boolean;
  signedName: string;
}

/** One consent in GET /api/consent: no preparer, typed name or IP. */
export interface PastConsent {
  id: string;
  consentType: string;
  purpose: string | null;
  recipientName: string | null;
  informationCovered: string | null;
  signedAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

/** The signed consent the server returns: the taxpayer's copy. */
export interface SignedConsent extends PastConsent {
  consentType: ConsentKind;
  purpose: string;
  informationCovered: string;
  formVersion: string;
  preparerName: string;
  signedName: string;
}

export interface ReturnChoice {
  id: string | number;
  taxYear?: number;
}

export const EMPTY_FIELDS: ConsentFields = {
  returnId: '',
  preparerName: '',
  recipientName: '',
  purpose: '',
  informationCovered: '',
  expiresOn: '',
  agreed: false,
  signedName: '',
};

export function startLanguage(): ConsentLanguage {
  return typeof navigator !== 'undefined' &&
    navigator.language.toLowerCase().startsWith('es')
    ? 'es'
    : 'en';
}

/** Characters in a "YYYY-MM-DD" date. */
const ISO_DATE_LENGTH = 10;

const MS_PER_MINUTE = 60_000;

/**
 * The taxpayer's own calendar date, "YYYY-MM-DD", some days from today. Uses
 * the browser's time zone, not UTC, so a US evening still counts as today.
 */
export function localIsoDate(daysAhead = 0): string {
  const day = new Date();
  day.setDate(day.getDate() + daysAhead);
  const local = day.getTime() - day.getTimezoneOffset() * MS_PER_MINUTE;
  return new Date(local).toISOString().slice(0, ISO_DATE_LENGTH);
}

/** Check the form before sending; return one message per field to fix. */
export function validateConsentFields(
  kind: ConsentKind,
  fields: ConsentFields,
  lang: ConsentLanguage,
): FormErrors {
  const text = FORM_TEXT[lang].errors;
  const errors: FormErrors = {};
  const requiredText: FieldName[] = [
    'returnId',
    'preparerName',
    'purpose',
    'informationCovered',
    'signedName',
  ];
  if (kind === 'disclosure') requiredText.push('recipientName');
  requiredText
    .filter((field) => !String(fields[field]).trim())
    .forEach((field) => {
      errors[field] = text[field];
    });
  if (fields.expiresOn && fields.expiresOn <= localIsoDate()) {
    errors.expiresOn = text.expiresOn;
  }
  if (!fields.agreed) errors.agreed = text.agreed;
  return errors;
}

export function requestBody(kind: ConsentKind, fields: ConsentFields) {
  return {
    returnId: fields.returnId,
    preparerName: fields.preparerName.trim(),
    purpose: fields.purpose.trim(),
    informationCovered: fields.informationCovered.trim(),
    signedName: fields.signedName.trim(),
    agreed: true,
    ...(kind === 'disclosure'
      ? { recipientName: fields.recipientName.trim() }
      : {}),
    ...(fields.expiresOn ? { expiresOn: fields.expiresOn } : {}),
  };
}

export function formatDate(iso: string, lang: ConsentLanguage): string {
  return new Date(iso).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** The signed consent as plain text, for "Save a copy". */
export function consentCopyText(
  consent: SignedConsent,
  wording: ConsentWording,
  lang: ConsentLanguage,
  labels: DetailLabels,
): string {
  const lines = [
    wording.pageTitle,
    '',
    ...wording.required,
    ...wording.notes,
    TIGTA_STATEMENT[lang],
    '',
    ...signedConsentRows(consent, lang, labels).map(
      ([label, value]) => `${label}: ${value}`,
    ),
    `${consent.formVersion} (${consent.id})`,
  ];
  return lines.join('\n');
}

export function LanguageChoice({
  lang,
  onChange,
}: {
  lang: ConsentLanguage;
  onChange: (lang: ConsentLanguage) => void;
}) {
  return (
    <div
      className="row no-print"
      role="group"
      aria-label={FORM_TEXT[lang].language}
    >
      <Button
        variant={lang === 'en' ? 'primary' : 'secondary'}
        aria-pressed={lang === 'en'}
        onClick={() => onChange('en')}
        lang="en"
      >
        English
      </Button>
      <Button
        variant={lang === 'es' ? 'primary' : 'secondary'}
        aria-pressed={lang === 'es'}
        onClick={() => onChange('es')}
        lang="es"
      >
        Español
      </Button>
    </div>
  );
}

export function RequiredStatements({
  wording,
  lang,
}: {
  wording: ConsentWording;
  lang: ConsentLanguage;
}) {
  return (
    <Card title={FORM_TEXT[lang].requiredHeading}>
      {wording.required.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {wording.notes.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <p>{TIGTA_STATEMENT[lang]}</p>
    </Card>
  );
}

/** Links to each field that needs fixing, shown above the form and focused. */
export function ErrorSummary({
  errors,
  lang,
  fieldIds,
  attempt,
}: {
  errors: FormErrors;
  lang: ConsentLanguage;
  fieldIds: Record<FieldName, string>;
  /** Counts sign attempts, so focus returns here after each failed try. */
  attempt: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const entries = Object.entries(errors) as [FieldName, string][];
  useEffect(() => {
    if (entries.length > 0) ref.current?.focus();
  }, [attempt, entries.length]);
  if (entries.length === 0) return null;
  return (
    <div ref={ref} tabIndex={-1} style={{ marginBottom: '1rem' }}>
      <Alert tone="danger" title={FORM_TEXT[lang].errorTitle}>
        <ul>
          {entries.map(([field, message]) => (
            <li key={field}>
              {/* The app uses hash routes, so a plain "#id" link would change
                  the page. Move focus to the field instead. */}
              <a
                href={`#${fieldIds[field]}`}
                onClick={(event) => {
                  event.preventDefault();
                  document.getElementById(fieldIds[field])?.focus();
                }}
              >
                {message}
              </a>
            </li>
          ))}
        </ul>
      </Alert>
    </div>
  );
}

/** Labels for the details the taxpayer typed into a consent. */
export interface DetailLabels {
  preparer: string;
  recipient: string;
  purpose: string;
  information: string;
}

/** Recipient (a consent to share only), purpose and information covered,
 * leaving out any that were not stored. */
function coveredRows(
  consent: PastConsent,
  labels: DetailLabels,
): [string, string][] {
  const rows: [string, string | null][] = [
    [labels.recipient, consent.recipientName],
    [labels.purpose, consent.purpose],
    [labels.information, consent.informationCovered],
  ];
  // A consent stored before these details existed has none of them.
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/** Label and value pairs of a signed consent, in the order of the copy. */
export function signedConsentRows(
  consent: SignedConsent,
  lang: ConsentLanguage,
  labels: DetailLabels,
): [string, string][] {
  const text = FORM_TEXT[lang];
  return [
    [labels.preparer, consent.preparerName],
    ...coveredRows(consent, labels),
    [text.signedBy, consent.signedName],
    [text.signedOn, formatDate(consent.signedAt, lang)],
    [text.endsOn, formatDate(consent.expiresAt, lang)],
  ];
}

/** True when a past consent is neither taken back nor past its end date. */
export function isActive(consent: PastConsent): boolean {
  return !consent.revokedAt && new Date(consent.expiresAt) > new Date();
}

/** Label and value pairs for one past consent, in reading order. */
export function pastConsentRows(
  consent: PastConsent,
  lang: ConsentLanguage,
  labels: DetailLabels,
): [string, string][] {
  const text = FORM_TEXT[lang];
  return [
    ...coveredRows(consent, labels),
    [text.endsOn, formatDate(consent.expiresAt, lang)],
    [
      text.status,
      consent.revokedAt
        ? text.statusRevoked(formatDate(consent.revokedAt, lang))
        : text[isActive(consent) ? 'statusActive' : 'statusEnded'],
    ],
  ];
}

/** POST /api/consent/:id/revoke, with the busy id and the last error. */
export function useRevokeConsent() {
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  async function revoke(id: string): Promise<SignedConsent | null> {
    setRevokingId(id);
    setRevokeError(null);
    try {
      const path = `/api/consent/${id}/revoke`;
      return (await api.post<{ consent: SignedConsent }>(path, {})).consent;
    } catch (err) {
      setRevokeError(errorMessage(err));
      return null;
    } finally {
      setRevokingId(null);
    }
  }
  return { revoke, revokingId, revokeError };
}

/**
 * The consents of one kind the taxpayer signed on a return, from
 * GET /api/consent. Revoking one updates the list in place.
 */
export function usePastConsents(returnId: string, kind: ConsentKind) {
  const [consents, setConsents] = useState<PastConsent[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const revoking = useRevokeConsent();
  useEffect(() => {
    // The screen remounts this list for each return, so state starts empty.
    let active = true;
    if (!returnId) return undefined;
    const query = `?returnId=${encodeURIComponent(returnId)}`;
    api
      .get<{ consents: PastConsent[] }>(`/api/consent${query}`)
      .then((data) => {
        if (active)
          setConsents(data.consents.filter((c) => c.consentType === kind));
      })
      .catch((err: unknown) => {
        if (active) setLoadError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [returnId, kind]);

  async function revoke(id: string): Promise<void> {
    const revoked = await revoking.revoke(id);
    if (!revoked) return;
    setConsents((list) =>
      list.map((c) =>
        c.id === id ? { ...c, revokedAt: revoked.revokedAt } : c,
      ),
    );
  }
  return { ...revoking, consents, loadError, revoke };
}

export default function ConsentToUse() {
  return <TaxpayerConsentForm kind="use" wording={USE_WORDING} />;
}
