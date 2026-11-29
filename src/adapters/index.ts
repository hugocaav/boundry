export type Composer = HTMLTextAreaElement | HTMLElement;

export interface SiteAdapter {
  name: string;

  composer(): Composer | null;

  sendButton(composer: Composer): HTMLButtonElement | null;

  isSend(target: Element, composer: Composer): boolean;

  /** A send-like control in the composer that isSend could not single out (checked, never trusted). */
  looksLikeSend?(target: Element, composer: Composer): boolean;

  isSubmit(target: Element, composer: Composer): boolean;

  attachments(composer: Composer): boolean;

  /** Number of attachment indicators in the composer (several may belong to one file). */
  attachmentCount?(composer: Composer): number;

  /** The attachment indicators themselves (chips, remove buttons), so each can be identified. */
  attachmentElements?(composer: Composer): Element[];

  sending(composer: Composer): boolean;

  unsupported(): boolean;

  /** Send controls and editors that stay blocked while no single composer is recognized. */
  guard?: { send: string; editor: string };

  /** The visible message box around the editor (notices float above it). */
  frame?(composer: Composer): Element | null;

  /** AI assistant response containers where local SessionVault placeholders can be unmasked. */
  responseContainers?(): Element[];
}

const visible = (el: HTMLElement) => el.isConnected && el.getClientRects().length > 0;

const editable = (el: Element | null): Composer | null =>
  el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly
    ? el
    : el instanceof HTMLElement && el.isContentEditable
      ? el
      : null;

interface Site {
  name: string;
  hosts: string[];
  composer: string;
  /** The composer's own container, where its Send and Stop controls live. */
  scope(c: Composer, controls: string): Element | null;
  /** Where pending attachment chips render; must exclude files already in the conversation. */
  attachmentRoot(c: Composer, scope: Element | null): Element | null | undefined;
  send: string;
  stop: string;
  attachments: string;
  unsupported?: string;
  responses?: string;
  guard: { send: string; editor: string };
}

// Nearest ancestor holding a Send/Stop control: the composer's toolbar, not the whole page.
const around = (c: Composer, controls: string) => {
  for (let n = c.parentElement, i = 0; n && i < 10; n = n.parentElement, i++)
    if (n.querySelector(controls)) return n;
  return null;
};
const enclosing = (c: Composer, scope: Element | null) =>
  c.closest('fieldset, form') ?? scope?.parentElement;

// ChatGPT and Gemini selectors were inspected live. Claude and Copilot need sign-in to inspect,
// so theirs are best-effort; an unknown layout fails closed (no single composer, no send).
const SITES: Site[] = [
  {
    name: 'ChatGPT',
    hosts: ['chatgpt.com', 'chat.openai.com'],
    composer:
      '#prompt-textarea, [data-composer-body] .ProseMirror[role="textbox"][contenteditable="true"]',
    scope: (c) => c.closest('[data-composer-body]') ?? c.closest('form'),
    attachmentRoot: (_c, scope) => scope?.parentElement,
    send: 'button[data-testid="send-button"], button[type="submit"], button[aria-label="Send prompt"], button[aria-label="Send message"], button[aria-label="Send"], button[aria-label="Enviar mensaje"], button[aria-label="Enviar prompt"], button[aria-label="Enviar"]',
    stop: 'button[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="Stop"], button[aria-label="Detener generación"], button[aria-label="Detener"]',
    attachments:
      '[data-testid*="attachment"], [data-testid*="file-upload"], [data-composer-file], [data-boundry-attachment], button[aria-label^="Remove file"], button[aria-label^="Remove attachment"]',
    unsupported:
      '[data-message-author-role="user"] [contenteditable="true"], [data-testid="voice-mode-dialog"]',
    responses:
      '[data-message-author-role="assistant"], article[data-testid^="conversation-turn-"], main, body',
    guard: {
      send: '[data-composer-body] button[type="submit"], [data-composer-body] button[data-testid="send-button"]',
      editor: '[data-composer-body] [role="textbox"]',
    },
  },
  {
    name: 'Claude',
    hosts: ['claude.ai'],
    composer:
      '.ProseMirror[contenteditable="true"], [data-testid="chat-input"][contenteditable="true"]',
    scope: around,
    attachmentRoot: enclosing,
    send: 'button[aria-label="Send message"], button[aria-label="Send Message"], button[aria-label="Enviar mensaje"], button[aria-label="Enviar"]',
    stop: 'button[aria-label="Stop response"], button[aria-label="Stop Response"], button[aria-label="Detener respuesta"]',
    attachments:
      '[data-testid="file-thumbnail"], [data-boundry-attachment], button[aria-label^="Remove file"], button[aria-label^="Remove attachment"]',
    responses:
      '[data-testid="assistant-message"], .font-claude-message, .font-claude-response, [data-is-streaming], main, body',
    guard: {
      send: 'fieldset button[aria-label="Send message"], fieldset button[aria-label="Enviar mensaje"]',
      editor: '.ProseMirror[contenteditable="true"]',
    },
  },
  {
    name: 'Gemini',
    hosts: ['gemini.google.com'],
    composer:
      'rich-textarea .ql-editor[role="textbox"][contenteditable="true"], .ql-editor[role="textbox"][contenteditable="true"]',
    scope: around,
    attachmentRoot: enclosing,
    send: 'button[aria-label="Send message"], button[aria-label="Enviar mensaje"], button[aria-label="Enviar"], button.send-button',
    stop: 'button[aria-label="Stop response"], button[aria-label="Detener respuesta"], button[aria-label="Detener"]',
    attachments:
      'uploader-file-preview, [data-test-id*="file-preview"], [data-boundry-attachment], button[aria-label^="Remove file"]',
    responses: 'model-response, message-content, .model-response-text, chat-window, main, body',
    guard: {
      send: '.input-area button[aria-label="Send message"], .input-area button[aria-label="Enviar mensaje"], .input-area button.send-button',
      editor: 'rich-textarea [role="textbox"]',
    },
  },
  {
    name: 'Copilot',
    hosts: ['copilot.microsoft.com', 'copilot.com'],
    composer: 'textarea#userInput, textarea[data-testid="composer-input"]',
    scope: around,
    attachmentRoot: enclosing,
    send: 'button[data-testid="submit-button"], button[aria-label="Submit message"]',
    stop: 'button[data-testid="stop-button"], button[aria-label="Interrupt message"], button[aria-label="Stop"]',
    attachments:
      '[data-testid="attachment-preview"], [data-boundry-attachment], button[aria-label^="Remove attachment"], button[aria-label^="Remove file"]',
    responses: '[data-content="ai-message"], .ac-textBlock',
    guard: {
      send: 'button[data-testid="submit-button"]',
      editor: 'textarea#userInput, textarea[data-testid="composer-input"]',
    },
  },
  {
    // Work/school Copilot. Editor, Send and container ids were read from a signed-in session;
    // the attachment chip and Stop selectors are still best-effort.
    name: 'Microsoft 365 Copilot',
    hosts: ['copilot.cloud.microsoft', 'm365.cloud.microsoft'],
    composer: '#m365-chat-editor-target-element[contenteditable="true"]',
    scope: around,
    attachmentRoot: (c, scope) =>
      c.closest('#m365-chat-input-shared-container') ?? scope?.parentElement,
    send: 'button.fai-SendButton[aria-label="Send"]',
    stop: 'button.fai-SendButton[aria-label^="Stop"], button[aria-label="Stop generating"]',
    attachments:
      '[data-testid*="attachment" i], [data-testid*="filechip" i], [data-boundry-attachment], button[aria-label^="Remove file"], button[aria-label^="Remove attachment"]',
    responses: '[data-tid="message-pane-layout"] [role="article"]',
    guard: {
      send: '#m365-chat-input-shared-container button.fai-SendButton',
      editor: '#m365-chat-editor-target-element',
    },
  },
];

export const SUPPORTED_HOSTS = SITES.flatMap((s) => s.hosts);

function siteAdapter(site: Site): SiteAdapter {
  const controls = `${site.send}, ${site.stop}`;
  const scope = (c: Composer) => site.scope(c, controls);
  return {
    name: site.name,

    composer() {
      const candidates = Array.from(document.querySelectorAll(site.composer))
        .map(editable)
        .filter((c): c is Composer => Boolean(c && visible(c)));

      return candidates.length === 1 ? candidates[0]! : null;
    },

    sendButton(c) {
      const buttons = Array.from(
        scope(c)?.querySelectorAll<HTMLButtonElement>(site.send) ?? [],
      ).filter(
        (b) =>
          visible(b) &&
          !b.matches(site.stop) &&
          !/(stop|cancel|detener|interrupt)/i.test(b.getAttribute('aria-label') ?? ''),
      );

      return buttons.length === 1 ? buttons[0]! : null;
    },

    isSend(target, c) {
      const button = this.sendButton(c);
      return Boolean(button && target.closest('button') === button);
    },

    looksLikeSend(target, c) {
      const button = target.closest('button');
      return Boolean(
        button &&
        scope(c)?.contains(button) &&
        button.matches(site.send) &&
        !button.matches(site.stop),
      );
    },

    isSubmit: (target, c) => target === c.closest('form'),

    attachments: (c) => Boolean(site.attachmentRoot(c, scope(c))?.querySelector(site.attachments)),

    attachmentCount: (c) =>
      site.attachmentRoot(c, scope(c))?.querySelectorAll(site.attachments).length ?? 0,

    attachmentElements: (c) => [
      ...(site.attachmentRoot(c, scope(c))?.querySelectorAll(site.attachments) ?? []),
    ],

    sending: (c) => Boolean(scope(c)?.querySelector(site.stop)),

    unsupported: () => Boolean(site.unsupported && document.querySelector(site.unsupported)),

    guard: site.guard,

    frame: scope,

    responseContainers: () =>
      site.responses ? [...document.querySelectorAll(site.responses)] : [],
  };
}

export function resolveAdapter(location: Pick<Location, 'hostname' | 'port'>): SiteAdapter | null {
  if (['localhost', '127.0.0.1'].includes(location.hostname) && location.port === '4173')
    return {
      name: 'Boundry controlled demo',

      composer: () => editable(document.querySelector('[data-boundry-composer]')),

      sendButton: () => document.querySelector<HTMLButtonElement>('[data-boundry-send]'),

      isSend: (target) => Boolean(target.closest('[data-boundry-send]')),

      isSubmit: (target, c) => target === c.closest('form'),

      attachments: (c) => Boolean(c.closest('form')?.querySelector('[data-boundry-attachment]')),

      attachmentCount: (c) =>
        c.closest('form')?.querySelectorAll('[data-boundry-attachment]').length ?? 0,

      attachmentElements: (c) => [
        ...(c.closest('form')?.querySelectorAll('[data-boundry-attachment]') ?? []),
      ],

      sending: (c) => c.getAttribute('data-boundry-submission-state') === 'accepted',

      unsupported: () => false,

      frame: (c) => c.closest('form'),

      responseContainers: () => [
        ...document.querySelectorAll('#response, [data-boundry-response]'),
      ],
    };

  const site = SITES.find((s) => s.hosts.includes(location.hostname));
  return site ? siteAdapter(site) : null;
}

export function readComposer(c: Composer): string {
  if (c instanceof HTMLTextAreaElement) return c.value;
  // ProseMirror paragraphs are logical lines, independent of CSS margins/innerText.
  const block = (n: Node) =>
    n instanceof HTMLElement && /^(P|DIV|LI|BLOCKQUOTE|H[1-6]|PRE)$/.test(n.tagName);
  const render = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent ?? '';
    if (n instanceof HTMLBRElement)
      return n.classList.contains('ProseMirror-trailingBreak') ? '' : '\n';
    const children = Array.from(n.childNodes);
    if (children.length === 1 && children[0] instanceof HTMLBRElement && block(n)) return '';
    return children
      .map(
        (child, i) =>
          (i > 0 && (block(child) || block(children[i - 1]!)) ? '\n' : '') + render(child),
      )
      .join('');
  };
  return render(c);
}

export function writeComposer(c: Composer, text: string): boolean {
  if (!c.isConnected) return false;

  c.focus();

  if (c instanceof HTMLTextAreaElement) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(c, text);
    c.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }),
    );
  } else {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(c);
    selection?.removeAllRanges();
    selection?.addRange(range);

    // Chrome cannot natively edit block children of an inline host (M365 Copilot's <span>), and
    // Lexical reverts DOM edits it did not make. Such editors accept text through their paste
    // handler, which applies it asynchronously; the caller's delayed check confirms the result.
    // If the editor ignores the paste, the draft is untouched and that check reports sync_error.
    if (c.dataset.lexicalEditor === 'true' || getComputedStyle(c).display.startsWith('inline')) {
      // Lexical copies the DOM selection on the async 'selectionchange'; pasting before that would
      // insert at the old caret and append instead of replace.
      let done = false;
      const paste = () => {
        if (done || !c.isConnected) return;
        done = true;
        const data = new DataTransfer();
        data.setData('text/plain', text);
        c.dispatchEvent(
          new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
        );
      };
      document.addEventListener('selectionchange', () => setTimeout(paste, 0), { once: true });
      setTimeout(paste, 100); // selectionchange may not fire if the selection was already "all"
      return true;
    }

    const lines = text.split('\n');
    if (!document.execCommand('insertText', false, lines[0]!)) return false;
    for (const line of lines.slice(1)) {
      if (!document.execCommand('insertLineBreak', false)) return false;
      if (line && !document.execCommand('insertText', false, line)) return false;
    }
  }

  return readComposer(c) === text;
}
