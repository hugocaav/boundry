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
    'Boundry cannot confirm protection here. Open a supported chat or reload the tab. If it stays unavailable, do not rely on it on this page.',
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
    'New messages on ChatGPT, Claude, Gemini and Copilot. Attached files are checked first. Not covered: cloud pickers, voice, edits to past messages.',
  redaction: 'Redaction changes your draft. Review it, then press Send yourself.',
  saved: 'Settings saved on this device.',
  saving: 'Saving…',
  saveError: 'Could not save. Try again.',
  loadError: 'Could not read settings. Reload before editing.',
  blocked: 'SUBMISSION BLOCKED',
  attachmentBlocked: 'ATTACHMENT BLOCKED',
  redactRequired: 'REDACTION REQUIRED',
  reviewBefore: 'REVIEW BEFORE SHARING',
  sensitive: 'Sensitive information detected',
  unchecked: 'This prompt could not be checked',
  sensitiveDetail: 'Review the detected information before sharing your message.',
  too_long: 'This prompt exceeds the 100,000-character scan limit. Shorten it before sending.',
  attachments:
    'An attachment here was not checked by Boundry (for example, one added from a cloud drive, or added before a settings or page change). Remove the attachments and attach the files from this device again.',
  sync_error:
    'The editor did not confirm this change. Review the draft and try again; nothing was sent by Boundry.',
  send_timeout:
    'The AI site did not confirm the send within 15 seconds. Check the conversation before retrying.',
  file_sensitive: 'The original file was not attached.',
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
  file_unscannable: 'The original file was not attached because it could not be inspected.',
  file_incomplete:
    'Part of this file (images or embedded content) could not be inspected, so the original was not attached.',
  fileTitleUnscannable: 'File could not be safely inspected',
  fileTitleIncomplete: 'File could not be fully inspected',
  attachSanitized: 'Attach sanitized copy',
  fileSanitizedNote:
    'The sanitized copy is a new file built from the inspected text: sensitive values are replaced, and layout, images and embedded objects are removed. Files that could not be inspected are never attached.',
  fileChecking: 'Checking file locally…',
  fileClean: 'File scanned. No sensitive information detected.',
  fileBusy: 'Finish the current file review first.',
  fileFinding: 'sensitive finding',
  fileFindings: 'sensitive findings',
  fileNoFindings: 'no sensitive information found',
  fileNotInspected: 'could not be inspected',
  fileReason_unsupported_type: 'this file type cannot be inspected',
  fileReason_image: 'images cannot be inspected (no text recognition)',
  fileReason_encrypted: 'encrypted or password-protected',
  fileReason_legacy_office: 'old Office format (.doc/.xls/.ppt): save it as .docx/.xlsx/.pptx',
  fileReason_rtf: 'RTF is not supported: save it as .docx or .txt',
  fileReason_archive: 'archives cannot be inspected',
  fileReason_too_large: 'exceeds the inspection limits',
  fileReason_too_many: 'too many files at once (10 maximum)',
  fileReason_no_text: 'no readable text (scanned document?)',
  fileReason_malformed: 'damaged or invalid file',
  fileReason_timeout: 'inspection took too long',
  fileReason_error: 'inspection failed',
  fileReason_images: 'contains images that cannot be inspected; only a text copy can be attached',
  fileReason_embedded:
    'contains embedded files or objects that cannot be inspected; only a text copy can be attached',
  fileReason_macros: 'contains macros; only a text copy can be attached',
  fileReason_unreadable:
    'contains text that could not be decoded; only a text copy can be attached',
  fileReason_revisions:
    'keeps earlier edited versions that cannot be inspected; only a text copy can be attached',
  fileReason_sanitize_failed: 'a verified sanitized copy could not be created',
  fileNameSensitive: 'the file name itself contains sensitive information',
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
    'Boundry no puede confirmar la protección aquí. Abre un chat compatible o recarga la pestaña. Si sigue sin estar disponible, no confíes en él en esta página.',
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
    'Mensajes nuevos en ChatGPT, Claude, Gemini y Copilot. Los adjuntos se revisan antes. No incluye: archivos desde la nube, voz ni ediciones anteriores.',
  redaction: 'Ocultar datos modifica el borrador. Revísalo y pulsa Enviar tú mismo.',
  saved: 'Ajustes guardados en este dispositivo.',
  saving: 'Guardando…',
  saveError: 'No se pudo guardar. Inténtalo de nuevo.',
  loadError: 'No se pudieron leer los ajustes. Recarga antes de editarlos.',
  blocked: 'ENVÍO BLOQUEADO',
  attachmentBlocked: 'ADJUNTO BLOQUEADO',
  redactRequired: 'OCULTA LOS DATOS',
  reviewBefore: 'REVISA ANTES DE COMPARTIR',
  sensitive: 'Se detectó información sensible',
  unchecked: 'No se pudo revisar este mensaje',
  sensitiveDetail: 'Revisa la información detectada antes de compartir tu mensaje.',
  too_long: 'Este mensaje supera el límite de 100,000 caracteres. Acórtalo antes de enviarlo.',
  attachments:
    'Boundry no revisó un adjunto de este mensaje (por ejemplo, uno agregado desde la nube, o antes de un cambio de ajustes o de página). Quita los adjuntos y vuelve a adjuntar los archivos desde este dispositivo.',
  sync_error:
    'El editor no confirmó el cambio. Revisa el borrador e inténtalo de nuevo; Boundry no envió nada.',
  send_timeout:
    'El sitio de IA no confirmó el envío en 15 segundos. Revisa la conversación antes de volver a intentarlo.',
  file_sensitive: 'El archivo original no se adjuntó.',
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
  file_unscannable: 'El archivo original no se adjuntó porque no se pudo revisar.',
  file_incomplete:
    'Una parte del archivo (imágenes o contenido incrustado) no se pudo revisar, así que el original no se adjuntó.',
  fileTitleUnscannable: 'No se pudo revisar el archivo con seguridad',
  fileTitleIncomplete: 'No se pudo revisar todo el archivo',
  attachSanitized: 'Adjuntar copia sin datos sensibles',
  fileSanitizedNote:
    'La copia es un archivo nuevo creado a partir del texto revisado: los datos sensibles se reemplazan y se quitan el diseño, las imágenes y los objetos incrustados. Los archivos que no se pudieron revisar nunca se adjuntan.',
  fileChecking: 'Revisando el archivo en este dispositivo…',
  fileClean: 'Archivo revisado. No se detectó información sensible.',
  fileBusy: 'Termina primero la revisión del archivo actual.',
  fileFinding: 'dato sensible',
  fileFindings: 'datos sensibles',
  fileNoFindings: 'no se encontró información sensible',
  fileNotInspected: 'no se pudo revisar',
  fileReason_unsupported_type: 'este tipo de archivo no se puede revisar',
  fileReason_image: 'las imágenes no se pueden revisar (sin reconocimiento de texto)',
  fileReason_encrypted: 'cifrado o protegido con contraseña',
  fileReason_legacy_office:
    'formato antiguo de Office (.doc/.xls/.ppt): guárdalo como .docx/.xlsx/.pptx',
  fileReason_rtf: 'RTF no es compatible: guárdalo como .docx o .txt',
  fileReason_archive: 'los archivos comprimidos no se pueden revisar',
  fileReason_too_large: 'supera los límites de revisión',
  fileReason_too_many: 'demasiados archivos a la vez (máximo 10)',
  fileReason_no_text: 'no tiene texto legible (¿documento escaneado?)',
  fileReason_malformed: 'archivo dañado o no válido',
  fileReason_timeout: 'la revisión tardó demasiado',
  fileReason_error: 'la revisión falló',
  fileReason_images:
    'contiene imágenes que no se pueden revisar; solo se puede adjuntar una copia en texto',
  fileReason_embedded:
    'contiene archivos u objetos incrustados que no se pueden revisar; solo se puede adjuntar una copia en texto',
  fileReason_macros: 'contiene macros; solo se puede adjuntar una copia en texto',
  fileReason_unreadable:
    'contiene texto que no se pudo decodificar; solo se puede adjuntar una copia en texto',
  fileReason_revisions:
    'guarda versiones anteriores editadas que no se pueden revisar; solo se puede adjuntar una copia en texto',
  fileReason_sanitize_failed: 'no se pudo crear una copia verificada sin datos sensibles',
  fileNameSensitive: 'el nombre del archivo contiene información sensible',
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
