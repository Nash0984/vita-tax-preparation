export const CATEGORY_LABELS_EN: Record<string, string> = {
  amendment: 'Amendment',
  irs_notice: 'IRS Notice',
  state_notice: 'State Notice',
  refund_delay: 'Refund Delay',
  payment_problem: 'Payment Problem',
  identity_theft_fraud: 'Identity Theft / Fraud',
  filing_deadline: 'Filing Deadline',
  other: 'Other Support',
};

export const CATEGORY_LABELS_ES: Record<string, string> = {
  amendment: 'Enmienda',
  irs_notice: 'Aviso del IRS',
  state_notice: 'Aviso Estatal',
  refund_delay: 'Retraso de Reembolso',
  payment_problem: 'Problema de Pago',
  identity_theft_fraud: 'Robo de Identidad / Fraude',
  filing_deadline: 'Fecha Límite de Presentación',
  other: 'Otro Soporte',
};

export const STATUS_LABELS_EN: Record<string, string> = {
  open: 'Open',
  in_review: 'In Review',
  waiting_for_taxpayer: 'Action Required',
  escalated: 'Escalated',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const STATUS_LABELS_ES: Record<string, string> = {
  open: 'Abierto',
  in_review: 'En Revisión',
  waiting_for_taxpayer: 'Acción Requerida',
  escalated: 'Escalado',
  resolved: 'Resuelto',
  closed: 'Cerrado',
};

export function translateCategory(code: string, lang = 'en'): string {
  const map = lang === 'es' ? CATEGORY_LABELS_ES : CATEGORY_LABELS_EN;
  return map[code] || code;
}

export function translateStatus(code: string, lang = 'en'): string {
  const map = lang === 'es' ? STATUS_LABELS_ES : STATUS_LABELS_EN;
  return map[code] || code;
}

export function getStatusTone(
  status: string,
): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'resolved':
    case 'closed':
      return 'success';
    case 'waiting_for_taxpayer':
      return 'warning';
    case 'escalated':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function getCategoryGuidance(category: string, lang = 'en'): string {
  const isEs = lang === 'es';
  switch (category) {
    case 'amendment':
      return isEs
        ? 'Para enmendar su declaración, proporcionaremos instrucciones sobre la información necesaria. Espere a que un voluntario revise su caso.'
        : 'To amend your return, we will provide instructions on the required information. Please wait for a volunteer to review your case.';
    case 'irs_notice':
    case 'state_notice':
      return isEs
        ? 'Por favor, tenga listo su aviso para compartir. Un voluntario lo guiará para enviarlo de forma segura.'
        : 'Please have your notice ready to share. A volunteer will guide you on securely sending it.';
    case 'refund_delay':
      return isEs
        ? 'El IRS o estado pueden necesitar más tiempo para procesar. Revisaremos si requieren información adicional.'
        : 'The IRS or state may need more time to process. We will check if additional information is required.';
    case 'payment_problem':
      return isEs
        ? 'Revisaremos el comprobante de pago o las instrucciones de su declaración para asistirle.'
        : 'We will check the payment voucher or instructions from your return to assist you.';
    case 'identity_theft_fraud':
      return isEs
        ? 'Tomamos el robo de identidad con seriedad. Asegure su información y siga las instrucciones del voluntario cuidadosamente.'
        : 'We take identity theft seriously. Secure your information and follow volunteer instructions carefully.';
    case 'filing_deadline':
      return isEs
        ? 'Atenderemos las preguntas sobre su fecha límite pronto.'
        : 'We will address questions about your deadline shortly.';
    default:
      return isEs
        ? 'Un voluntario revisará su caso y le indicará los próximos pasos.'
        : 'A volunteer will review your case and provide next steps.';
  }
}

export function isReturnIdRequired(category: string): boolean {
  return category === 'amendment';
}

export function isDueDateRequired(category: string): boolean {
  return ['irs_notice', 'state_notice', 'filing_deadline'].includes(category);
}

export function getResolutionCodeOptions(
  category: string,
): { value: string; label: string }[] {
  const common = { value: 'referred_out', label: 'Referred Out' };
  switch (category) {
    case 'amendment':
      return [
        {
          value: 'amended_return_created',
          label:
            'Linked amendment preparation created (still needs consent/signature/review/transmission)',
        },
        { value: 'amendment_not_required', label: 'Amendment Not Required' },
        common,
      ];
    case 'irs_notice':
    case 'state_notice':
      return [
        { value: 'response_submitted', label: 'Response Submitted' },
        { value: 'no_response_required', label: 'No Response Required' },
        common,
      ];
    case 'refund_delay':
      return [
        { value: 'refund_released', label: 'Refund Released' },
        { value: 'irs_trace_requested', label: 'IRS Trace Requested' },
        common,
      ];
    case 'payment_problem':
      return [
        {
          value: 'payment_arrangement_confirmed',
          label: 'Payment Arrangement Confirmed',
        },
        { value: 'payment_issue_corrected', label: 'Payment Issue Corrected' },
        common,
      ];
    case 'identity_theft_fraud':
      return [
        {
          value: 'identity_protection_steps_completed',
          label: 'Identity Protection Steps Completed',
        },
        {
          value: 'referred_to_irs_identity_support',
          label: 'Referred to IRS Identity Support',
        },
        common,
      ];
    case 'filing_deadline':
      return [
        { value: 'filed_by_deadline', label: 'Filed by Deadline' },
        { value: 'extension_confirmed', label: 'Extension Confirmed' },
        common,
      ];
    case 'other':
    default:
      return [{ value: 'resolved', label: 'Resolved' }, common];
  }
}

export const EVENT_LABELS_EN: Record<string, string> = {
  created: 'Case Created',
  updated: 'Case Updated',
  note: 'Note Added',
  status_changed: 'Status Changed',
  assigned: 'Case Assigned',
  escalated: 'Case Escalated',
  resolved: 'Case Resolved',
  closed: 'Case Closed',
};

export const EVENT_LABELS_ES: Record<string, string> = {
  created: 'Caso Creado',
  updated: 'Caso Actualizado',
  note: 'Nota Agregada',
  status_changed: 'Estado Cambiado',
  assigned: 'Caso Asignado',
  escalated: 'Caso Escalado',
  resolved: 'Caso Resuelto',
  closed: 'Caso Cerrado',
};

export function translateEvent(code: string, lang = 'en'): string {
  const map = lang === 'es' ? EVENT_LABELS_ES : EVENT_LABELS_EN;
  return map[code] || code.replace(/_/g, ' ');
}

export function getLocalizedError(
  err: unknown,
  lang: string,
  isStaff: boolean,
): string {
  // Always use server English message for staff
  if (isStaff && err instanceof Error) return err.message;

  if (lang === 'es') {
    if (err && typeof err === 'object' && 'code' in err) {
      const e = err as any;
      if (e.code === 'network_error')
        return 'No pudimos conectarnos al servidor. Por favor, compruebe su conexión e inténtelo de nuevo.';
      if (e.status === 401)
        return 'Su sesión ha expirado. Por favor, inicie sesión y vuelva a intentarlo.';
      if (e.status === 403)
        return 'No tiene permiso para realizar esta acción.';
      if (e.status === 404) return 'No pudimos encontrar lo que buscaba.';
      if (e.status === 429)
        return 'Demasiados intentos. Por favor, espere un momento e inténtelo de nuevo.';
    }
    return 'Algo salió mal. Por favor, inténtelo de nuevo.';
  }

  // English fallback for non-staff or default
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}

export const UI = {
  en: {
    loadingCases: 'Loading cases...',
    loadingCaseDetails: 'Loading case details...',
    errorLoadingData: 'Error loading data',
    errorTitle: 'Error',
    cancel: 'Cancel',
    createCase: 'Create Case',
    dashboardTitle: 'Post-Filing Support',
    dashboardSubtitleTaxpayer:
      'Track issues with your tax return and get help from our volunteers.',
    dashboardSubtitleStaff:
      'Manage and resolve post-filing issues and IRS notices securely.',
    openNewCase: 'Open New Case',
    yourCases: 'Your Cases',
    agencyWorkQueue: 'Agency Work Queue',
    noCases: 'No active cases found.',
    taxpayerEmptyPrompt:
      'If you received a notice from the IRS or have a problem with your refund, open a new case to get help.',
    reference: 'Reference',
    caseReference: 'Case',
    updated: 'Updated',
    backToDash: 'Back to Post-Filing',
    caseDetails: 'Case Details',
    created: 'Created',
    lastUpdated: 'Last Updated',
    dueDate: 'Due Date',
    resolved: 'Resolved',
    resolutionSummary: 'Resolution Summary',
    activityTimeline: 'Activity Timeline',
    noEvents: 'No events recorded.',
    needHelp: 'Need Help?',
    taxpayerNotePrompt:
      'If you have questions about this case, you can leave a secure message for our volunteers.',
    message: 'Message',
    sendMessage: 'Send Message',
    staffOnly: '(Staff Only)',
    currentStatus: 'Current Status',
    statusGuidanceResolved: 'This case has been resolved.',
    statusGuidanceWaiting:
      'We need additional information from you to proceed.',
    statusGuidanceReviewing: 'Our volunteers are reviewing the information.',
    guidanceTitle: 'Next Steps',
    languageSelector: 'Language / Idioma',
    categoryLabel: 'Category',
    returnIdLabel: 'Return ID',
    returnIdOptionalLabel: 'Return ID (Optional)',
    returnIdHintRequired: 'Required for this category.',
    returnIdHintOptional:
      'If this is related to a specific tax return, enter the ID.',
    summaryLabel: 'Summary',
    summaryPlaceholder: 'Brief description of the issue',
    detailsLabel: 'Details',
    detailsPlaceholder: 'Please provide any additional information.',
    dueDateLabel: 'Due Date',
    addNote: 'Add Note',
  },
  es: {
    loadingCases: 'Cargando casos...',
    loadingCaseDetails: 'Cargando detalles del caso...',
    errorLoadingData: 'Error al cargar datos',
    errorTitle: 'Error',
    cancel: 'Cancelar',
    createCase: 'Crear Caso',
    dashboardTitle: 'Soporte Posterior a la Presentación',
    dashboardSubtitleTaxpayer:
      'Haga seguimiento a los problemas con su declaración y reciba ayuda de nuestros voluntarios.',
    dashboardSubtitleStaff:
      'Administre y resuelva problemas y avisos del IRS de forma segura.',
    openNewCase: 'Abrir Nuevo Caso',
    yourCases: 'Sus Casos',
    agencyWorkQueue: 'Fila de Trabajo de la Agencia',
    noCases: 'No se encontraron casos activos.',
    taxpayerEmptyPrompt:
      'Si recibió un aviso del IRS o tiene un problema con su reembolso, abra un nuevo caso para recibir ayuda.',
    reference: 'Referencia',
    caseReference: 'Caso',
    updated: 'Actualizado',
    backToDash: 'Volver a Soporte',
    caseDetails: 'Detalles del Caso',
    created: 'Creado',
    lastUpdated: 'Última Actualización',
    dueDate: 'Fecha de Vencimiento',
    resolved: 'Resuelto',
    resolutionSummary: 'Resumen de Resolución',
    activityTimeline: 'Historial de Actividad',
    noEvents: 'No hay eventos registrados.',
    needHelp: '¿Necesita Ayuda?',
    taxpayerNotePrompt:
      'Si tiene preguntas sobre este caso, puede dejar un mensaje seguro para nuestros voluntarios.',
    message: 'Mensaje',
    sendMessage: 'Enviar Mensaje',
    staffOnly: '(Solo Personal)',
    currentStatus: 'Estado Actual',
    statusGuidanceResolved: 'Este caso ha sido resuelto.',
    statusGuidanceWaiting:
      'Necesitamos información adicional suya para proceder.',
    statusGuidanceReviewing:
      'Nuestros voluntarios están revisando la información.',
    guidanceTitle: 'Próximos Pasos',
    languageSelector: 'Idioma / Language',
    categoryLabel: 'Categoría',
    returnIdLabel: 'ID de Declaración',
    returnIdOptionalLabel: 'ID de Declaración (Opcional)',
    returnIdHintRequired: 'Requerido para esta categoría.',
    returnIdHintOptional:
      'Si esto está relacionado con una declaración de impuestos específica, ingrese el ID.',
    summaryLabel: 'Resumen',
    summaryPlaceholder: 'Breve descripción del problema',
    detailsLabel: 'Detalles',
    detailsPlaceholder:
      'Por favor proporcione cualquier información adicional.',
    dueDateLabel: 'Fecha de Vencimiento',
    addNote: 'Agregar Nota',
  },
};
