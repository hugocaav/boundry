export type Composer = HTMLTextAreaElement | HTMLElement;
export interface SiteAdapter {
  name: string;
  composer(): Composer | null;
  sendButton(composer: Composer): HTMLButtonElement | null;
  isSend(target: Element, composer: Composer): boolean;
  isSubmit(target: Element, composer: Composer): boolean;
}

const editable = (node: Element | null): Composer | null => {
  if (node instanceof HTMLTextAreaElement && !node.disabled && !node.readOnly) return node;
  if (node instanceof HTMLElement && node.isContentEditable) return node;
  return null;
};
export function resolveAdapter(location: Pick<Location, 'hostname' | 'port'>): SiteAdapter | null {
  if (['localhost', '127.0.0.1'].includes(location.hostname) && location.port === '4173')
    return {
      name: 'Boundry controlled demo',
      composer: () => editable(document.querySelector('[data-boundry-composer]')),
      sendButton: () => document.querySelector<HTMLButtonElement>('[data-boundry-send]'),
      isSend: (target) => Boolean(target.closest('[data-boundry-send]')),
      isSubmit: (target, composer) => target === composer.closest('form'),
    };
  if (['chatgpt.com', 'chat.openai.com'].includes(location.hostname))
    return {
      name: 'ChatGPT · experimental adapter',
      composer: () => editable(document.querySelector('#prompt-textarea')),
      sendButton: (composer) =>
        (composer.closest('form') ?? document).querySelector<HTMLButtonElement>(
          'button[data-testid="send-button"], button[aria-label="Send prompt"], button[aria-label="Send message"]',
        ),
      isSend(target, composer) {
        return target.closest('button') === this.sendButton(composer);
      },
      isSubmit: (target, composer) => target === composer.closest('form'),
    };
  return null;
}
export function readComposer(composer: Composer): string {
  return composer instanceof HTMLTextAreaElement ? composer.value : composer.innerText;
}
export function writeComposer(composer: Composer, text: string): boolean {
  composer.focus();
  if (composer instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(composer, text);
    composer.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }),
    );
    composer.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(composer);
    selection?.removeAllRanges();
    selection?.addRange(range);
    // insertText integrates with contenteditable editor undo/input handling; no HTML is injected.
    if (!document.execCommand('insertText', false, text)) return false;
  }
  return readComposer(composer) === text;
}
