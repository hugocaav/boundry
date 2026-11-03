export type Language = 'en' | 'es';
const en = {
  protection: 'Protection',
  settings: 'Settings',
  back: 'Back',
  language: 'Language',
  checking: 'Checking protection…',
  active: 'Protection Active',
  disabled: 'Protection paused',
  unsupported: 'Unavailable here',
  error: 'Checks unavailable',
  review: 'Review required',
  pending: 'Waiting for the AI site',
  activeDetail: 'Your new text messages are checked before you send.',
  disabledDetail: 'Messages can be sent without checks.',
  unsupportedDetail:
    'Open ChatGPT, Claude, Gemini or Copilot. If it is already open, reload the tab.',
  errorDetail: 'Reload this tab to restore checks. Supported sends remain blocked.',
  reviewDetail: 'Review the flagged information in your message.',
  pendingDetail: 'Waiting for confirmation that your message was sent.',
  checkingDetail: 'Connecting to this page.',
  rules: 'What gets checked',
  ssn: 'Social Security number',
  token: 'Tokens & API keys',
  email: 'Email addresses',
  phone: 'Phone numbers',
  payment_card: 'Payment cards',
  password: 'Passwords',
  private_key: 'Private keys',
  confidential: 'Company terms',
  block: 'Block',
  warn: 'Review',
  enable: 'Enable protection',
  enabledHint: 'Check messages before sending.',
  scope:
    'For new messages on ChatGPT, Claude, Gemini and Copilot. Text files are checked when attached; other files, voice and edits to past messages are not.',
  redaction: 'Redaction changes your draft. Review it, then press Send yourself.',
  saved: 'Settings saved on this device.',
  saving: 'Saving…',
  saveError: 'Could not save. Try again.',
  loadError: 'Could not read settings. Reload before editing.',
  blocked: 'SUBMISSION BLOCKED',
  redactRequired: 'REDACTION REQUIRED',
  reviewBefore: 'REVIEW BEFORE SHARING',
  sensitive: 'Sensitive information detected',
  unchecked: 'This prompt could not be checked',
  sensitiveDetail: 'Review the detected information before sharing your message.',
  too_long: 'This prompt exceeds the 100,000-character scan limit. Shorten it before sending.',
  attachments: 'Remove the attachment: only text files (.txt, .csv, .json, .md…) can be checked.',
  sync_error:
    'The editor did not confirm this change. Review the draft and try again; nothing was sent by Boundry.',
  send_timeout:
    'The AI site did not confirm the send within 15 seconds. Check the conversation before retrying.',
  file_sensitive: 'This file contains sensitive information, so it was not attached.',
  file_review: 'This file contains information to review before attaching it.',
  unavailable: 'No supported send control is available. Review the page before trying again.',
  scan_error: 'Boundry could not complete a local check. Reload before trying again.',
  possibleToken: 'Token (possible secret)',
  cancel: 'Cancel',
  edit: 'Edit prompt',
  redact: 'Redact draft',
  proceed: 'Send anyway',
  attachAnyway: 'Attach anyway',
  redacted: 'Redacted. Review before sending.',
  pasted: 'Pasted text contains',
  pastedHint: 'You will review it before sending.',
  terms: 'Company terms',
  termsHint:
    'One per line: client names, project codenames, internal labels. Matches ask for review.',
  saveTerms: 'Save terms',
  termsError: 'Each term needs 3–100 characters; up to 50 terms.',
  activity: 'Last 7 days on this device',
  statBlocked: 'Blocked',
  statWarned: 'Reviewed',
  statRedacted: 'Redacted',
  statSentAnyway: 'Sent anyway',
  statFiles: 'Files stopped',
  exportActivity: 'Export',
  clearActivity: 'Clear',
  activityNote: 'Counts only. No message text is stored.',
};
const es: typeof en = {
  protection: 'Protección',
  settings: 'Ajustes',
  back: 'Volver',
  language: 'Idioma',
  checking: 'Comprobando protección…',
  active: 'Protección Activa',
  disabled: 'Protección pausada',
  unsupported: 'No disponible aquí',
  error: 'Revisión no disponible',
  review: 'Revisión necesaria',
  pending: 'Esperando al sitio de IA',
  activeDetail: 'Tus mensajes nuevos de texto se revisan antes de enviarlos.',
  disabledDetail: 'Los mensajes se pueden enviar sin revisión.',
  unsupportedDetail:
    'Abre ChatGPT, Claude, Gemini o Copilot. Si ya está abierto, recarga la pestaña.',
  errorDetail:
    'Recarga esta pestaña para restablecer la revisión. Los envíos compatibles siguen bloqueados.',
  reviewDetail: 'Revisa la información señalada en tu mensaje.',
  pendingDetail: 'Esperando la confirmación del envío de tu mensaje.',
  checkingDetail: 'Conectando con esta página.',
  rules: 'Qué se revisa',
  ssn: 'Número de seguro social',
  token: 'Tokens y claves API',
  email: 'Correos electrónicos',
  phone: 'Teléfonos',
  payment_card: 'Tarjetas de pago',
  password: 'Contraseñas',
  private_key: 'Claves privadas',
  confidential: 'Términos de la empresa',
  block: 'Bloquear',
  warn: 'Revisar',
  enable: 'Activar protección',
  enabledHint: 'Revisar mensajes antes de enviarlos.',
  scope:
    'Mensajes nuevos en ChatGPT, Claude, Gemini y Copilot. Los archivos de texto se revisan al adjuntarlos; otros archivos, la voz y las ediciones anteriores no.',
  redaction: 'Ocultar datos modifica el borrador. Revísalo y pulsa Enviar tú mismo.',
  saved: 'Ajustes guardados en este dispositivo.',
  saving: 'Guardando…',
  saveError: 'No se pudo guardar. Inténtalo de nuevo.',
  loadError: 'No se pudieron leer los ajustes. Recarga antes de editarlos.',
  blocked: 'ENVÍO BLOQUEADO',
  redactRequired: 'OCULTA LOS DATOS',
  reviewBefore: 'REVISA ANTES DE COMPARTIR',
  sensitive: 'Se detectó información sensible',
  unchecked: 'No se pudo revisar este mensaje',
  sensitiveDetail: 'Revisa la información detectada antes de compartir tu mensaje.',
  too_long: 'Este mensaje supera el límite de 100,000 caracteres. Acórtalo antes de enviarlo.',
  attachments:
    'Quita el adjunto: solo se pueden revisar archivos de texto (.txt, .csv, .json, .md…).',
  sync_error:
    'El editor no confirmó el cambio. Revisa el borrador e inténtalo de nuevo; Boundry no envió nada.',
  send_timeout:
    'El sitio de IA no confirmó el envío en 15 segundos. Revisa la conversación antes de volver a intentarlo.',
  file_sensitive: 'Este archivo contiene información sensible, así que no se adjuntó.',
  file_review: 'Este archivo contiene información que debes revisar antes de adjuntarlo.',
  unavailable:
    'No hay un control de envío compatible. Revisa la página antes de volver a intentarlo.',
  scan_error: 'Boundry no pudo completar la revisión local. Recarga antes de volver a intentarlo.',
  possibleToken: 'Token (posible credencial)',
  cancel: 'Cancelar',
  edit: 'Editar mensaje',
  redact: 'Ocultar datos',
  proceed: 'Enviar de todos modos',
  attachAnyway: 'Adjuntar de todos modos',
  redacted: 'Datos ocultos. Revisa antes de enviar.',
  pasted: 'El texto pegado contiene',
  pastedHint: 'Lo revisarás antes de enviarlo.',
  terms: 'Términos de la empresa',
  termsHint:
    'Uno por línea: clientes, nombres de proyectos, etiquetas internas. Las coincidencias piden revisión.',
  saveTerms: 'Guardar términos',
  termsError: 'Cada término necesita 3–100 caracteres; hasta 50 términos.',
  activity: 'Últimos 7 días en este dispositivo',
  statBlocked: 'Bloqueados',
  statWarned: 'Revisados',
  statRedacted: 'Ocultados',
  statSentAnyway: 'Enviados igual',
  statFiles: 'Archivos detenidos',
  exportActivity: 'Exportar',
  clearActivity: 'Borrar',
  activityNote: 'Solo conteos. No se guarda el texto de los mensajes.',
};
let language: Language = 'en';
const listeners = new Set<() => void>();
let persist: (next: Language) => Promise<void> = async () => {};
export const getLanguage = () => language;
export const t = (key: keyof typeof en): string => ({ en, es })[language][key];
export function setLanguage(next: Language) {
  if (language === next) return;
  language = next;
  listeners.forEach((fn) => fn());
}
export function onLanguageChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function configureLanguagePersistence(save: typeof persist) {
  persist = save;
}
export async function changeLanguage(next: Language) {
  await persist(next);
  setLanguage(next);
}
export function createLanguageControl() {
  const group = document.createElement('div');
  group.className = 'language-control';
  group.setAttribute('role', 'group');
  const buttons = (['en', 'es'] as const).map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = value.toUpperCase();
    button.lang = value;
    button.setAttribute('aria-label', value === 'en' ? 'English' : 'Español');
    button.addEventListener('click', () => {
      buttons.forEach((b) => {
        b.disabled = true;
      });
      void changeLanguage(value)
        .then(() => {
          message.textContent = '';
        })
        .catch(() => {
          message.textContent = t('saveError');
        })
        .finally(() => {
          buttons.forEach((b) => {
            b.disabled = false;
          });
        });
    });
    group.append(button);
    return button;
  });
  const message = document.createElement('span');
  message.className = 'language-error';
  message.setAttribute('role', 'alert');
  group.append(message);
  const render = () => {
    group.setAttribute('aria-label', t('language'));
    buttons.forEach((button, i) =>
      button.setAttribute('aria-pressed', String(['en', 'es'][i] === language)),
    );
  };
  render();
  return { element: group, dispose: onLanguageChange(render) };
}
