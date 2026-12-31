import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type Locale = 'en' | 'es';

const STORAGE_KEY = 'vita_locale';

const MESSAGES = {
  en: {
    skipToMain: 'Skip to main content',
    brandTitle: 'VITA Tax Filing',
    brandSub: 'Free Volunteer Assistance',
    menuOpen: 'Close',
    menuClosed: 'Menu',
    mainNavLabel: 'Main navigation',
    navDashboard: 'My taxes',
    navIntake: 'Start return',
    navPrepare: 'Prepare returns',
    navCarryforward: 'Returning clients',
    navQualityReview: 'Quality review',
    navDocuments: 'Documents',
    navConsentToUse: 'Consent to use',
    navConsentToDisclose: 'Consent to share',
    navSiteAdmin: 'Site admin',
    navTaxRules: 'Tax rules',
    navInvite: 'Invite people',
    navPostFiling: 'Post-filing',
    navKnowledge: 'Rule search',
    navHelp: 'Help',
    navAccessibility: 'Accessibility',
    navSignOut: 'Sign out',
    navSignIn: 'Sign in',
    languageToggleLabel: 'Español',
    languageToggleAria: 'Switch language to Spanish',
    footerNotice:
      'VITA Tax Filing cannot send returns to the IRS or a state yet. Do not enter real taxpayer information.',
    footerTools: 'Applied Policy Systems tools',
    newTabHint: ' (opens in a new tab)',
    loginTitle: 'Sign in',
    loginSubtitle: 'Sign in to prepare your taxes or continue where you left off.',
    loginCardTitle: 'Your account',
    loginUsername: 'Username',
    loginPassword: 'Password',
    loginErrorTitle: 'We could not sign you in',
    loginMissingFields: 'Please enter both your username and password.',
    loginHelp: 'Need help signing in? Ask a VITA volunteer at your site.',
    loginInvitePrefix: 'Have an invitation?',
    loginInviteLink: 'Set up your account',
    intakeSavedTitle: 'Your answers are saved',
    intakeSavedDiy: 'You chose to file on your own. Have these items ready.',
    intakeSavedVita:
      'A trained volunteer will prepare your return. Bring these to your appointment.',
    dashboardTitle: 'My taxes',
    dashboardSubtitle: 'Track where each of your tax returns is in the process.',
    dashboardNoReturns: 'No returns yet',
    dashboardNoReturnsBody: 'You have not started a tax return yet.',
    dashboardStartNew: 'Start a new return',
    dashboardLoading: 'Loading your returns',
    dashboardLoadError: 'We could not load your returns',
    notificationsTitle: 'Notifications',
    notificationsEmpty: 'No updates right now.',
    notificationsMarkRead: 'Mark read',
    notificationsRead: 'Read',
    diyTitle: 'DIY self-filing',
    diySubtitle:
      'You prepare and sign this return yourself. This app cannot send returns to the IRS yet.',
  },
  es: {
    skipToMain: 'Ir al contenido principal',
    brandTitle: 'VITA Tax Filing',
    brandSub: 'Ayuda gratuita de voluntarios',
    menuOpen: 'Cerrar',
    menuClosed: 'Menú',
    mainNavLabel: 'Navegación principal',
    navDashboard: 'Mis impuestos',
    navIntake: 'Iniciar declaración',
    navPrepare: 'Preparar declaraciones',
    navCarryforward: 'Clientes que regresan',
    navQualityReview: 'Revisión de calidad',
    navDocuments: 'Documentos',
    navConsentToUse: 'Consentimiento de uso',
    navConsentToDisclose: 'Consentimiento para compartir',
    navSiteAdmin: 'Administración del sitio',
    navTaxRules: 'Reglas fiscales',
    navInvite: 'Invitar personas',
    navPostFiling: 'Seguimiento',
    navKnowledge: 'Buscar reglas',
    navHelp: 'Ayuda',
    navAccessibility: 'Accesibilidad',
    navSignOut: 'Cerrar sesión',
    navSignIn: 'Iniciar sesión',
    languageToggleLabel: 'English',
    languageToggleAria: 'Cambiar el idioma a inglés',
    footerNotice:
      'VITA Tax Filing aún no puede enviar declaraciones al IRS ni a un estado. No ingrese datos reales.',
    footerTools: 'Herramientas de Applied Policy Systems',
    newTabHint: ' (se abre en una pestaña nueva)',
    loginTitle: 'Iniciar sesión',
    loginSubtitle:
      'Inicie sesión para preparar sus impuestos o continuar donde quedó.',
    loginCardTitle: 'Su cuenta',
    loginUsername: 'Usuario',
    loginPassword: 'Contraseña',
    loginErrorTitle: 'No pudimos iniciar su sesión',
    loginMissingFields: 'Ingrese su usuario y su contraseña.',
    loginHelp: '¿Necesita ayuda? Pregunte a un voluntario de VITA en su sitio.',
    loginInvitePrefix: '¿Tiene una invitación?',
    loginInviteLink: 'Crear su cuenta',
    intakeSavedTitle: 'Sus respuestas se guardaron',
    intakeSavedDiy:
      'Eligió presentar por su cuenta. Tenga listos estos documentos.',
    intakeSavedVita:
      'Un voluntario capacitado preparará su declaración. Lleve esto a su cita.',
    dashboardTitle: 'Mis impuestos',
    dashboardSubtitle:
      'Vea en qué paso se encuentra cada una de sus declaraciones.',
    dashboardNoReturns: 'Aún no hay declaraciones',
    dashboardNoReturnsBody: 'Aún no ha iniciado una declaración de impuestos.',
    dashboardStartNew: 'Iniciar una nueva declaración',
    dashboardLoading: 'Cargando sus declaraciones',
    dashboardLoadError: 'No pudimos cargar sus declaraciones',
    notificationsTitle: 'Notificaciones',
    notificationsEmpty: 'No hay avisos por ahora.',
    notificationsMarkRead: 'Marcar como leída',
    notificationsRead: 'Leída',
    diyTitle: 'Declaración por su cuenta (DIY)',
    diySubtitle:
      'Usted prepara y firma esta declaración. Esta aplicación aún no puede enviarla al IRS.',
  },
} as const;

export type MessageKey = keyof typeof MESSAGES.en;

function readInitialLocale(): Locale {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(STORAGE_KEY) === 'es' ? 'es' : 'en';
    }
  } catch {
    // Ignore storage access errors and stay on English.
  }
  return 'en';
}

export interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: MessageKey) => string;
}

const defaultValue: I18nContextValue = {
  locale: 'en',
  setLocale: () => {},
  t: (key) => MESSAGES.en[key],
};

const I18nContext = createContext<I18nContextValue>(defaultValue);

export function LanguageProvider({
  children,
  initialLocale,
}: {
  children: ReactNode;
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(
    () => initialLocale ?? readInitialLocale(),
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  const t = useCallback(
    (key: MessageKey) => MESSAGES[locale][key] ?? MESSAGES.en[key],
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, t }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
