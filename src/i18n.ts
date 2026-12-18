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
  redactVault: 'Redact with vault',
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
    'Part of this file could not be inspected (see the reason below), so the original was not attached.',
  fileTitleUnscannable: 'File could not be safely inspected',
  fileTitleIncomplete: 'File could not be fully inspected',
  attachSanitized: 'Attach sanitized copy',
  attachTextCopy: 'Attach text-only copy',
  attachWithText: 'Attach, using text-only copies where needed',
  fileCopyNote:
    'Copies are new files of the same type, built from the inspected file: detected values are replaced by [REDACTED_…] placeholders, and author names and other personal document properties are removed. Each line says what changes. Originals are never attached.',
  copyAttaches: 'attaches',
  copyNone: 'no {format} copy',
  copyTextOnly:
    'a text-only copy ({name}) can be attached instead; it keeps only the text: layout, formatting, pictures and charts are lost',
  copyNotAttached: 'this file will not be attached',
  copyOriginal: 'the original is attached',
  fmt_docx: 'Word document',
  fmt_xlsx: 'Excel workbook',
  fmt_pptx: 'PowerPoint presentation',
  fmt_pdf: 'PDF',
  fmt_csv: 'CSV',
  fmt_json: 'JSON',
  fmt_jsonl: 'JSON Lines',
  fmt_text: 'text',
  fid_layout: 'layout kept',
  fid_structure: 'structure kept',
  fid_text: 'text only, layout not kept',
  change_metadata_removed: 'author and company properties removed',
  change_authors_anonymized: 'comment and revision authors anonymized',
  change_thumbnail_removed: 'preview thumbnail removed',
  change_printer_settings_removed: 'printer settings removed',
  change_pictures_removed: 'pictures removed (they could not be inspected)',
  change_chart_data_removed: 'embedded chart data removed; charts keep their saved values',
  change_formulas_recalculated:
    'formula results are recalculated when opened; results that used replaced values change',
  change_formulas_replaced: 'formulas holding a value were replaced by text',
  change_numbers_to_text: 'sensitive numbers became text placeholders',
  change_sheets_renamed: 'sheets named with a value were renamed',
  change_names_removed: 'named ranges, properties or rules holding a value were removed',
  change_keys_renamed: 'keys that became equal were numbered',
  change_text_may_reflow: 'placeholders are longer than the values, so text may reflow',
  change_annotations_removed: 'annotations, links or form data holding a value were removed',
  change_values_blacked_out: 'values removed from the page and covered with black boxes',
  limit_images: 'it contains pictures that cannot be inspected',
  limit_embedded: 'it contains embedded files or objects',
  limit_macros: 'it contains macros',
  limit_signed: 'it is digitally signed',
  limit_encrypted: 'it is encrypted',
  limit_external_data: 'it holds external links, connections or pivot data',
  limit_fonts: 'its text cannot be mapped to characters reliably',
  limit_unsupported: 'it contains content Boundry cannot rewrite safely',
  limit_unverified: 'the copy could not be verified',
  limit_too_large: 'the copy would exceed the size limits',
  limit_timeout: 'building the copy took too long',
  limit_context_invalidated: 'Boundry was updated or reloaded; refresh this page to create copies',
  limit_init: 'the isolated sanitizer could not start',
  limit_messaging: 'the isolated sanitizer did not respond',
  limit_processing: 'the isolated sanitizer stopped while building the copy',
  limit_cancelled: 'the copy was cancelled',
  fileSanitizedNote:
    'A text-only copy is a new file built from the inspected text: sensitive values are replaced, and layout, images and embedded objects are removed. Files that could not be inspected are never attached.',
  fileChecking: 'Checking file locally…',
  fileClean: 'File scanned. No sensitive information detected.',
  fileBusy: 'Finish the current file review first.',
  fileFinding: 'sensitive finding',
  fileFindings: 'sensitive findings',
  fileNoFindings: 'no sensitive information found',
  fileNoFindingsPartial:
    'no sensitive information found in the parts that could be inspected; inspection incomplete, so the original is not attached',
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
  fileReason_preview:
    'its text was inspected, but its preview picture or printer settings cannot be (a copy leaves them out)',
  fileReason_images: 'contains images that cannot be inspected',
  fileReason_embedded: 'contains embedded files or objects that cannot be inspected',
  fileReason_macros: 'contains macros',
  fileReason_unreadable: 'contains text that could not be decoded',
  fileReason_revisions: 'keeps earlier edited versions that cannot be inspected',
  fileNameSensitive: 'the file name itself contains sensitive information',
  exportReceipt: 'Export receipt (.json)',
  receiptExported: 'Verification receipt downloaded (hashes & counts only).',
  packsTitle: 'Compliance packs',
  packsHint: 'Optional local rule sets for regulated workflows. Zero cloud calls.',
  pack_hipaa: 'Healthcare / HIPAA',
  pack_devsecops: 'Dev / SecOps',
  pack_pci: 'Finance / PCI-DSS',
  pack_legal: 'Legal / Clinic NDA',
  vaultToggle: 'Session vault & live unmask',
  vaultHint:
    'Use consistent placeholders ([EMAIL_1]) and restore real values locally in AI replies.',
  managedNotice: 'Organization policy applies. The lists below show only your personal additions.',
  zeroEgressBadge: 'Zero-egress · Local only',
  vaultShowReal: 'Show real',
  vaultShowPlaceholders: 'Show masked',
  vaultClear: 'Clear vault',
  vaultTooltip: 'Restored locally by Boundry — never sent to the AI',
  fmt_image: 'image',
  change_pixels_blacked_out: 'detected text burned with opaque black boxes and EXIF stripped',
  fileReason_hidden_injection:
    'contains suspicious hidden-text / prompt-injection instructions inside the document',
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
  redactVault: 'Ocultar con bóveda',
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
    'Una parte del archivo no se pudo revisar (ver el motivo abajo), así que el original no se adjuntó.',
  fileTitleUnscannable: 'No se pudo revisar el archivo con seguridad',
  fileTitleIncomplete: 'No se pudo revisar todo el archivo',
  attachSanitized: 'Adjuntar copia sin datos sensibles',
  attachTextCopy: 'Adjuntar copia solo de texto',
  attachWithText: 'Adjuntar, con copias solo de texto donde haga falta',
  fileCopyNote:
    'Las copias son archivos nuevos del mismo tipo, creados a partir del archivo revisado: los datos detectados se reemplazan por marcadores [REDACTED_…] y se quitan los nombres de autor y otras propiedades personales del documento. Cada línea indica qué cambia. Los originales nunca se adjuntan.',
  copyAttaches: 'se adjunta',
  copyNone: 'sin copia {format}',
  copyTextOnly:
    'en su lugar se puede adjuntar una copia solo de texto ({name}); conserva solo el texto: se pierden el diseño, el formato, las imágenes y los gráficos',
  copyNotAttached: 'este archivo no se adjuntará',
  copyOriginal: 'se adjunta el original',
  fmt_docx: 'documento de Word',
  fmt_xlsx: 'libro de Excel',
  fmt_pptx: 'presentación de PowerPoint',
  fmt_pdf: 'PDF',
  fmt_csv: 'CSV',
  fmt_json: 'JSON',
  fmt_jsonl: 'JSON Lines',
  fmt_text: 'de texto',
  fid_layout: 'diseño conservado',
  fid_structure: 'estructura conservada',
  fid_text: 'solo texto, sin diseño',
  change_metadata_removed: 'se quitan las propiedades de autor y empresa',
  change_authors_anonymized: 'se anonimizan los autores de comentarios y revisiones',
  change_thumbnail_removed: 'se quita la miniatura de vista previa',
  change_printer_settings_removed: 'se quita la configuración de impresora',
  change_pictures_removed: 'se quitan las imágenes (no se pudieron revisar)',
  change_chart_data_removed:
    'se quitan los datos incrustados de los gráficos; conservan los valores guardados',
  change_formulas_recalculated:
    'los resultados de las fórmulas se recalculan al abrir; cambian los que usaban datos reemplazados',
  change_formulas_replaced: 'las fórmulas que contenían un dato se reemplazaron por texto',
  change_numbers_to_text: 'los números sensibles pasaron a ser marcadores de texto',
  change_sheets_renamed: 'se renombraron las hojas cuyo nombre contenía un dato',
  change_names_removed: 'se quitaron nombres, propiedades o reglas que contenían un dato',
  change_keys_renamed: 'las claves que quedaron iguales se numeraron',
  change_text_may_reflow:
    'los marcadores son más largos que los datos, así que el texto puede moverse',
  change_annotations_removed: 'se quitaron anotaciones, vínculos o datos de formulario con un dato',
  change_values_blacked_out: 'los datos se quitan de la página y se cubren con recuadros negros',
  limit_images: 'contiene imágenes que no se pueden revisar',
  limit_embedded: 'contiene archivos u objetos incrustados',
  limit_macros: 'contiene macros',
  limit_signed: 'tiene firma digital',
  limit_encrypted: 'está cifrado',
  limit_external_data: 'contiene vínculos externos, conexiones o datos de tablas dinámicas',
  limit_fonts: 'su texto no se puede asignar a caracteres con fiabilidad',
  limit_unsupported: 'contiene contenido que Boundry no puede reescribir con seguridad',
  limit_unverified: 'no se pudo verificar la copia',
  limit_too_large: 'la copia superaría los límites de tamaño',
  limit_timeout: 'crear la copia tardó demasiado',
  limit_context_invalidated:
    'Boundry se actualizó o se recargó; actualiza esta página para crear copias',
  limit_init: 'el saneador aislado no pudo iniciarse',
  limit_messaging: 'el saneador aislado no respondió',
  limit_processing: 'el saneador aislado se detuvo al crear la copia',
  limit_cancelled: 'se canceló la copia',
  fileSanitizedNote:
    'Una copia solo de texto es un archivo nuevo creado a partir del texto revisado: los datos sensibles se reemplazan y se quitan el diseño, las imágenes y los objetos incrustados. Los archivos que no se pudieron revisar nunca se adjuntan.',
  fileChecking: 'Revisando el archivo en este dispositivo…',
  fileClean: 'Archivo revisado. No se detectó información sensible.',
  fileBusy: 'Termina primero la revisión del archivo actual.',
  fileFinding: 'dato sensible',
  fileFindings: 'datos sensibles',
  fileNoFindings: 'no se encontró información sensible',
  fileNoFindingsPartial:
    'no se encontró información sensible en las partes que se pudieron revisar; la revisión está incompleta, así que el original no se adjunta',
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
  fileReason_preview:
    'su texto se revisó, pero su imagen de vista previa o su configuración de impresora no se pueden revisar (una copia las omite)',
  fileReason_images: 'contiene imágenes que no se pueden revisar',
  fileReason_embedded: 'contiene archivos u objetos incrustados que no se pueden revisar',
  fileReason_macros: 'contiene macros',
  fileReason_unreadable: 'contiene texto que no se pudo decodificar',
  fileReason_revisions: 'guarda versiones anteriores editadas que no se pueden revisar',
  fileNameSensitive: 'el nombre del archivo contiene información sensible',
  exportReceipt: 'Exportar recibo (.json)',
  receiptExported: 'Recibo de verificación descargado (solo hashes y conteos).',
  packsTitle: 'Paquetes de cumplimiento',
  packsHint: 'Reglas locales opcionales para entornos regulados. Cero llamadas a la nube.',
  pack_hipaa: 'Salud / HIPAA',
  pack_devsecops: 'Dev / SecOps',
  pack_pci: 'Finanzas / PCI-DSS',
  pack_legal: 'Legal / NDA Clínica',
  vaultToggle: 'Bóveda de sesión y desenmascarado',
  vaultHint:
    'Usa marcadores consistentes ([EMAIL_1]) y restaura valores reales localmente en las respuestas.',
  managedNotice:
    'Se aplica la política de tu organización. Las listas solo muestran tus reglas personales.',
  zeroEgressBadge: 'Cero salida · Solo local',
  vaultShowReal: 'Ver reales',
  vaultShowPlaceholders: 'Ver ocultos',
  vaultClear: 'Limpiar bóveda',
  vaultTooltip: 'Restaurado localmente por Boundry — nunca enviado a la IA',
  fmt_image: 'imagen',
  change_pixels_blacked_out:
    'texto sensible cubierto en píxeles negros y metadatos EXIF eliminados',
  fileReason_hidden_injection:
    'contiene texto oculto sospechoso o instrucciones de prompt injection en el documento',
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
