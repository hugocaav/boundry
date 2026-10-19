import { LABELS, type Assessment } from '../core/types';

export interface WarningActions {
  close(): void;
  edit(): void;
  redact?(): void;
  proceed?(): void;
}
export function showWarning(result: Assessment, actions: WarningActions): () => void {
  const previousFocus = document.activeElement;
  const host = document.createElement('boundry-warning');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all:initial; color-scheme:light; }
    * { box-sizing:border-box; }
    dialog { width:min(520px, calc(100vw - 32px)); max-height:calc(100dvh - 32px); overflow:auto; border:1px solid #cbd5d3; border-radius:16px; padding:30px; background:#fff; color:#18342f; font:15px/1.6 'Segoe UI',sans-serif; box-shadow:0 24px 100px #102b3540; }
    dialog::backdrop { background:#102b3577; }
    .brand { font-size:12px; font-weight:700; letter-spacing:.15em; color:#50645f; }
    .status { margin:20px 0 6px; color:#9f2727; font-weight:700; font-size:13px; }
    h2 { font-size:25px; line-height:1.25; letter-spacing:-.6px; margin:0 0 14px; }
    p { margin:10px 0; color:#4a5f59; }
    ul { padding-left:20px; margin:18px 0; }
    .actions { display:flex; flex-wrap:wrap; gap:10px; margin-top:24px; }
    button { border:1px solid #bbc9c4; background:white; color:#18342f; font:600 14px 'Segoe UI',sans-serif; padding:11px 15px; border-radius:7px; cursor:pointer; }
    button.primary { background:#1d5748; color:white; border-color:#1d5748; }
    button:focus-visible { outline:3px solid #3177b2; outline-offset:3px; }
    small { display:block; margin-top:18px; color:#586a65; font-size:12px; }
  `;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'boundry-title');
  dialog.setAttribute('aria-describedby', 'boundry-description');
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string, className?: string) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  dialog.append(
    el('div', 'BOUNDRY', 'brand'),
    el(
      'div',
      result.decision === 'BLOCK'
        ? 'SUBMISSION BLOCKED'
        : result.decision === 'REDACT'
          ? 'REDACTION REQUIRED'
          : 'REVIEW BEFORE SHARING',
      'status',
    ),
  );
  const title = el(
    'h2',
    result.reason ? 'This prompt could not be checked' : 'Sensitive information detected',
  );
  title.id = 'boundry-title';
  const description = el(
    'p',
    result.reason === 'too_long'
      ? 'This prompt exceeds the 100,000-character scan limit. Shorten it before sending.'
      : result.reason
        ? 'Boundry could not complete a local check. Edit the prompt or reload this page before trying again.'
        : 'This prompt contains information your organization considers sensitive. Review it before sharing with an AI service.',
  );
  description.id = 'boundry-description';
  dialog.append(title, description);
  const list = document.createElement('ul');
  for (const type of new Set(result.findings.map((f) => f.type)))
    list.append(el('li', LABELS[type]));
  if (list.childElementCount) dialog.append(list);
  const buttons = el('div', '', 'actions');
  const addButton = (label: string, action: () => void, primary = false) => {
    const b = el('button', label, primary ? 'primary' : undefined);
    b.type = 'button';
    b.addEventListener('click', action);
    buttons.append(b);
  };
  addButton('Cancel', actions.close);
  addButton('Edit prompt', actions.edit);
  if (actions.redact) addButton('Redact & continue', actions.redact, true);
  if (actions.proceed) addButton('Send anyway', actions.proceed);
  dialog.append(
    buttons,
    el(
      'small',
      'Checked on this device. Prompt text is never saved by Boundry. Redaction covers detected fields only.',
    ),
  );
  root.append(style, dialog);
  document.documentElement.append(host);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    actions.close();
  });
  dialog.showModal();
  return () => {
    dialog.close();
    host.remove();
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
  };
}
