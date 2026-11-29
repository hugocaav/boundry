import { LABELS, type Assessment } from '../core/types';
import { CATEGORIES } from '../profile';
import { createLanguageControl, getLanguage, onLanguageChange, t } from '../i18n';

export interface WarningActions {
  close(): void;
  edit?(): void;
  redact?(): void;
  /** Redact using reversible in-memory session placeholders ([EMAIL_1]) + live unmask. */
  redactVault?(): void;
  proceed?(): void;
  proceedLabel?: 'proceed' | 'attachAnyway';
  /** Attach verified sanitized copies of reviewed files (file dialogs only). */
  sanitize?(): void;
  /** Attach text-only copies for files without a same-format copy (explicitly chosen). */
  textOnly?(): void;
  textOnlyLabel?: 'attachTextCopy' | 'attachWithText';
  /** What the copies are: same-format copies, text-only renditions, or both. */
  sanitizeNotes?: ('fileCopyNote' | 'fileSanitizedNote')[];
  /** Download a local zero-secret verification receipt (SHA-256 + counts). */
  exportReceipt?(): void;
}
/** `lines` replaces the category list with one localized line per reviewed file. */
export function showWarning(
  result: Assessment,
  actions: WarningActions,
  lines?: (() => string)[],
): () => void {
  const previousFocus = document.activeElement;
  const host = document.createElement('boundry-warning');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all:initial; color-scheme:light; }
    * { box-sizing:border-box; }
    ::selection { color:#ffffff; background:#00677e; text-shadow:none; }
    dialog { width:min(360px, calc(100vw - 32px)); max-height:calc(100dvh - 32px); overflow:auto; border:1px solid #d0e1e7; border-radius:12px; padding:24px; background:#f8fbfc; color:#18323c; font:13px/1.6 'Boundry DM Sans','DM Sans',sans-serif; box-shadow:0 12px 40px #18323c20; animation:arrive 180ms ease-out; }
    dialog::backdrop { background:#102b354d; }
    .top { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:24px; }
    .status { color:#006b85; font-size:10px; font-weight:650; letter-spacing:.04em; }
    h2 { font-size:24px; line-height:1.2; letter-spacing:-.7px; margin:0 0 12px; font-weight:650; }
    p { margin:0 0 16px; color:#536b75; }
    ul { padding:14px 14px 14px 30px; margin:18px 0; background:#e7f6fa; border-radius:7px; }
    .actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:22px; }
    button { border:1px solid #c3d6de; background:#fff; color:#18323c; font:600 12px 'Boundry DM Sans','DM Sans',sans-serif; padding:10px 12px; border-radius:7px; cursor:pointer; }
    button:hover { background:#e7f6fa; }
    button.primary { background:#007f9e; color:#fff; border-color:#007f9e; }
    button.primary:hover { background:#006b85; }
    button:focus-visible { outline:2px solid #007d9b; outline-offset:3px; }
    button:disabled { opacity:.5; cursor:wait; }
    .note { font-size:12px; }
    .language-control { display:flex; gap:2px; position:relative; }
    .language-control button { border:0; border-radius:5px; padding:6px 8px; background:transparent; color:#536b75; font-size:11px; min-height:28px; }
    .language-control button[aria-pressed='true'] { color:#006b85; background:#dff3f8; }
    .language-error:not(:empty) { position:absolute; right:0; top:32px; width:200px; background:white; color:#a12d2d; padding:8px; border:1px solid #c3d6de; border-radius:5px; }
    @keyframes arrive { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
    @media(prefers-reduced-motion:reduce) { dialog { animation:none; } }
  `;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'boundry-title');
  dialog.setAttribute('aria-describedby', 'boundry-description');
  const translations: (() => void)[] = [];
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    copy: () => string,
    className?: string,
  ) => {
    const node = document.createElement(tag);
    const render = () => {
      node.textContent = copy();
    };
    translations.push(render);
    render();
    if (className) node.className = className;
    return node;
  };
  const top = document.createElement('div');
  top.className = 'top';
  const language = createLanguageControl();
  top.append(
    el(
      'div',
      () =>
        t(
          result.decision === 'BLOCK' && result.reason?.startsWith('file_')
            ? 'attachmentBlocked'
            : result.decision === 'BLOCK'
              ? 'blocked'
              : result.decision === 'REDACT'
                ? 'redactRequired'
                : 'reviewBefore',
        ),
      'status',
    ),
    language.element,
  );
  const title = el('h2', () =>
    t(
      result.reason === 'file_unscannable'
        ? 'fileTitleUnscannable'
        : result.reason === 'file_incomplete'
          ? 'fileTitleIncomplete'
          : result.reason && !result.reason.startsWith('file_')
            ? 'unchecked'
            : 'sensitive',
    ),
  );
  title.id = 'boundry-title';
  const description = el('p', () => t(result.reason ?? 'sensitiveDetail'));
  description.id = 'boundry-description';
  dialog.append(top, title, description);
  const list = document.createElement('ul');
  for (const type of new Set(result.findings.map((f) => f.type))) {
    list.append(
      el('li', () =>
        type === 'token' && result.findings.some((f) => f.ruleId === 'possible-token')
          ? t('possibleToken')
          : (CATEGORIES as string[]).includes(type)
            ? t(type as (typeof CATEGORIES)[number])
            : LABELS[type],
      ),
    );
  }
  for (const line of lines ?? []) list.append(el('li', line));
  if (list.childElementCount) dialog.append(list);
  if (actions.redact) dialog.append(el('p', () => t('redaction'), 'note'));
  if (actions.sanitize || actions.textOnly)
    for (const note of actions.sanitizeNotes ?? ['fileSanitizedNote'])
      dialog.append(el('p', () => t(note), 'note'));
  const buttons = document.createElement('div');
  buttons.className = 'actions';
  const addButton = (key: Parameters<typeof t>[0], action: () => void, primary = false) => {
    const button = el('button', () => t(key), primary ? 'primary' : undefined);
    button.type = 'button';
    button.addEventListener('click', action);
    buttons.append(button);
  };
  addButton('cancel', actions.close);
  if (actions.edit) addButton('edit', actions.edit);
  if (actions.redact) addButton('redact', actions.redact, true);
  if (actions.redactVault) addButton('redactVault', actions.redactVault);
  if (actions.sanitize) addButton('attachSanitized', actions.sanitize, true);
  if (actions.textOnly)
    addButton(actions.textOnlyLabel ?? 'attachTextCopy', actions.textOnly, !actions.sanitize);
  if (actions.exportReceipt) addButton('exportReceipt', actions.exportReceipt);
  if (actions.proceed) addButton(actions.proceedLabel ?? 'proceed', actions.proceed);
  dialog.append(buttons);
  const render = () => {
    host.lang = getLanguage();
    translations.forEach((fn) => fn());
  };
  render();
  const unlanguage = onLanguageChange(render);
  root.append(style, dialog);
  document.documentElement.append(host);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    actions.close();
  });
  dialog.showModal();
  // The safe cancellation action is the initial focus, not the language selector.
  buttons.querySelector('button')?.focus();
  return () => {
    unlanguage();
    language.dispose();
    dialog.close();
    host.remove();
    if (document.hasFocus() && previousFocus instanceof HTMLElement && previousFocus.isConnected)
      previousFocus.focus();
  };
}
