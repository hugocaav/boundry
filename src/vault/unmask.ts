// Live client-side DOM unmasking for AI responses using the ephemeral in-memory SessionVault.
import { SessionVault, VAULT_TOKEN_RE } from './session-vault';

const STYLE_ID = 'boundry-unmask-style';

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    span[data-boundry-unmasked] {
      border-bottom: 1.5px dashed #0086a8;
      background: rgba(0, 134, 168, 0.1);
      border-radius: 3px;
      padding: 0 2px;
    }
    span[data-boundry-unmasked][data-boundry-revealed="false"] {
      border-bottom-style: dotted;
      background: rgba(83, 107, 117, 0.12);
    }
  `;
  (document.head ?? document.documentElement).append(style);
}

export interface LiveUnmasker {
  scan(): void;
  isRevealed(): boolean;
  setRevealed(next: boolean): void;
  clear(): void;
  dispose(): void;
}

/**
 * Watches AI assistant response containers and replaces known SessionVault placeholders
 * (e.g. [EMAIL_1]) visually in-place with their original local values — never touching composers.
 */
export function createLiveUnmasker(
  vault: SessionVault,
  getRoots: () => Element[],
  getTooltip: () => string,
): LiveUnmasker {
  let revealed = false;
  // Only update nodes we created. Keep the placeholder in page-readable text.
  const owned = new Map<HTMLSpanElement, { token: string; view: ShadowRoot }>();
  let disposed = false;
  let scheduled = false;

  const updateExistingSpans = () => {
    const tooltip = getTooltip();
    for (const [span, { token, view }] of owned) {
      const entry = vault.resolve(token);
      if (!entry || !span.isConnected) {
        view.textContent = token;
        owned.delete(span);
        span.replaceWith(document.createTextNode(token));
        continue;
      }
      span.setAttribute('data-boundry-revealed', String(revealed));
      span.title = tooltip;
      const desired = revealed ? entry.value : token;
      if (view.textContent !== desired) view.textContent = desired;
    }
  };

  const processNode = (root: Node) => {
    if (!vault.size()) return;
    ensureStyle();
    const tooltip = getTooltip();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (
          parent.closest(
            '[contenteditable="true"], [role="textbox"], textarea, input, boundry-warning, boundry-status, [data-boundry-notice], script, style, [data-boundry-unmasked]',
          )
        )
          return NodeFilter.FILTER_REJECT;
        const text = node.nodeValue ?? '';
        return text.includes('[') && text.includes('_')
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      },
    });
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      textNodes.push(current as Text);
      current = walker.nextNode();
    }
    for (const node of textNodes) {
      const value = node.nodeValue ?? '';
      const re = new RegExp(VAULT_TOKEN_RE.source, 'g');
      let match: RegExpExecArray | null;
      let cursor = 0;
      let replaced = false;
      const frag = document.createDocumentFragment();
      while ((match = re.exec(value)) !== null) {
        const token = match[0];
        const entry = vault.resolve(token);
        if (!entry) continue;
        if (match.index > cursor) {
          frag.append(document.createTextNode(value.slice(cursor, match.index)));
        }
        const span = document.createElement('span');
        span.setAttribute('data-boundry-unmasked', token);
        span.setAttribute('data-boundry-revealed', String(revealed));
        span.title = tooltip;
        span.textContent = token;
        const view = span.attachShadow({ mode: 'closed' });
        view.textContent = revealed ? entry.value : token;
        owned.set(span, { token, view });
        frag.append(span);
        cursor = match.index + token.length;
        replaced = true;
      }
      if (replaced) {
        if (cursor < value.length) frag.append(document.createTextNode(value.slice(cursor)));
        node.replaceWith(frag);
      }
    }
  };

  const processRoot = (root: Element) => {
    processNode(root);
    // Also traverse open Shadow DOM roots (e.g. Gemini Angular custom elements), skipping Boundry UI.
    const elements = root.querySelectorAll('*');
    for (const el of elements) {
      if (el.tagName === 'BOUNDRY-WARNING' || el.tagName === 'BOUNDRY-STATUS') continue;
      if (el.shadowRoot) processNode(el.shadowRoot);
    }
  };

  const scan = () => {
    if (disposed) return;
    updateExistingSpans();
    if (!vault.size()) return;
    for (const root of getRoots()) processRoot(root);
  };

  const schedule = () => {
    if (disposed || scheduled || !vault.size()) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan();
    });
  };

  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
  });

  const unvault = vault.onChange(() => {
    if (!vault.size()) updateExistingSpans();
    else schedule();
  });

  return {
    scan,
    isRevealed: () => revealed,
    setRevealed(next: boolean) {
      revealed = next;
      scan();
    },
    clear() {
      revealed = false;
      vault.clear();
      updateExistingSpans();
    },
    dispose() {
      vault.clear();
      disposed = true;
      observer.disconnect();
      unvault();
      document.getElementById(STYLE_ID)?.remove();
    },
  };
}
