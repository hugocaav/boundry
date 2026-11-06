import { browser } from 'wxt/browser';
import { assessDemo, assessFile, CATEGORIES } from './profile';
import { redact } from './core/redactor';
import { readComposer, writeComposer, type SiteAdapter, type Composer } from './adapters';
import { showWarning } from './ui/dialog';
import type { Assessment, SensitiveFinding } from './core/types';
import type { Settings } from './settings';
import type { ActivityEvent } from './activity';
import { onLanguageChange, t } from './i18n';

export const VERSION = '0.3.3';
const TEXT_FILE =
  /\.(txt|csv|tsv|json|jsonl|md|markdown|log|xml|ya?ml|ini|cfg|conf|env|sql|html?|css|js|ts|py|java|cs|go|rb|php|sh)$/i;
const MAX_FILE_BYTES = 5_000_000;
const isTextFile = (f: File) =>
  f.size <= MAX_FILE_BYTES &&
  (f.type.startsWith('text/') || f.type === 'application/json' || TEXT_FILE.test(f.name));

type Snapshot = { composer: Composer; text: string; route: string; revision: number };
export function installProtection(adapter: SiteAdapter, initial: Settings) {
  let settings = initial,
    ready = false,
    disposed = false,
    revision = 0;
  let review: Snapshot | undefined,
    closeDialog: (() => void) | undefined,
    permit: Snapshot | undefined;
  let pending:
    | (Snapshot & { types: Set<string>; chain: boolean; timer: ReturnType<typeof setTimeout> })
    | undefined;
  let last: { composer: Composer; text: string; route: string; at: number } | undefined;
  let error: Assessment['reason'] | undefined;
  let syncBlocked: string | undefined;
  // Attachments are allowed only when every file this page received went through the scanner.
  let files: 'none' | 'clean' | 'unscanned' = 'none';
  let filesAt = 0;
  const replayed = new WeakSet<Event>();
  let noticeCopy: (() => string) | undefined;
  // A paste notice appears before the pasted text lands, so only an emptied box clears it.
  let noticeHadText = false;
  const report = (event: ActivityEvent, findings: SensitiveFinding[]) => {
    const categories = [...new Set(findings.map((f) => f.type as string))].filter((c) =>
      (CATEGORIES as string[]).includes(c),
    );
    void browser.runtime.sendMessage({ type: 'boundry-activity', event, categories }).catch(() => {
      /* Counts are best-effort; protection never waits for them. */
    });
  };
  const showNotice = (c: Composer, copy: () => string, timeout: number) => {
    document.querySelector('[data-boundry-notice]')?.remove();
    const notice = document.createElement('div');
    notice.setAttribute('data-boundry-notice', '');
    notice.setAttribute('role', 'status');
    notice.textContent = copy();
    noticeCopy = copy;
    noticeHadText = false;
    // Float above the composer instead of joining the site's layout, which stretched or hid it.
    const box = c.getBoundingClientRect();
    notice.style.cssText = `position:fixed;z-index:2147483646;left:${Math.max(8, box.left)}px;max-width:min(${Math.max(160, box.width)}px,calc(100vw - 16px));box-sizing:border-box;font:500 12px/1.4 'Boundry DM Sans',sans-serif;color:#fff;background:#0086a8;padding:6px 10px;border-radius:6px;box-shadow:0 2px 8px #0003;pointer-events:none`;
    document.documentElement.append(notice);
    const above = box.top - notice.offsetHeight - 8;
    notice.style.top = `${above >= 8 ? above : box.bottom + 8}px`;
    setTimeout(() => notice.remove(), timeout);
  };
  const snapshot = (c: Composer): Snapshot => ({
    composer: c,
    text: readComposer(c),
    route: location.href,
    revision,
  });
  const matches = (s: Snapshot) =>
    !disposed &&
    s.revision === revision &&
    s.route === location.href &&
    adapter.composer() === s.composer &&
    s.composer.isConnected &&
    readComposer(s.composer) === s.text;
  const close = () => {
    const fn = closeDialog;
    closeDialog = undefined;
    review = undefined;
    permit = undefined;
    fn?.();
  };
  const clearPending = () => {
    if (pending) clearTimeout(pending.timer);
    pending = undefined;
  };
  const warn = (result: Assessment, c: Composer) => {
    close();
    review = snapshot(c);
    const original = review;
    if (result.findings.length)
      report(result.decision === 'BLOCK' ? 'blocked' : 'warned', result.findings);
    closeDialog = showWarning(result, {
      close,
      edit: () => {
        close();
        if (c.isConnected) c.focus();
      },
      redact: result.reason
        ? undefined
        : () => {
            if (!matches(original)) {
              close();
              return;
            }
            const fresh = assessDemo(readComposer(c), settings.terms);
            if (fresh.reason) {
              close();
              warn(fresh, c);
              return;
            }
            const sanitized = redact(readComposer(c), fresh.findings);
            close();
            if (!writeComposer(c, sanitized)) {
              syncBlocked = readComposer(c);
              error = 'sync_error';
              warn({ decision: 'BLOCK', findings: [], reason: 'sync_error' }, c);
              return;
            }
            // Some editors (Lexical/M365) apply the change later and store invisible characters
            // (NBSP, zero-width, trailing empty line); allow 1.5 s and ignore those differences.
            const deadline = Date.now() + 1500;
            const visible = (s: string) =>
              s
                .replace(/\p{Cf}/gu, '')
                .replace(/\s+/g, ' ')
                .trim();
            const verify = () => {
              if (
                disposed ||
                !c.isConnected ||
                adapter.composer() !== c ||
                location.href !== original.route
              )
                return;
              if (visible(readComposer(c)) !== visible(sanitized)) {
                if (Date.now() < deadline) {
                  requestAnimationFrame(verify);
                  return;
                }
                syncBlocked = readComposer(c);
                error = 'sync_error';
                warn({ decision: 'BLOCK', findings: [], reason: 'sync_error' }, c);
                return;
              }
              error = undefined;
              report('redacted', fresh.findings);
              showNotice(c, () => t('redacted'), 10_000);
              c.focus();
            };
            requestAnimationFrame(() => requestAnimationFrame(verify));
          },
      proceed:
        result.decision === 'WARN' && !result.reason
          ? () => {
              if (
                !matches(original) ||
                assessDemo(readComposer(c), settings.terms).decision !== 'WARN' ||
                (adapter.attachments(c) && files !== 'clean')
              ) {
                close();
                return;
              }
              const button = adapter.sendButton(c);
              if (!button || button.disabled) {
                close();
                error = 'unavailable';
                warn({ decision: 'BLOCK', findings: [], reason: 'unavailable' }, c);
                return;
              }
              close();
              report('sentAnyway', result.findings);
              permit = original;
              try {
                button.click();
              } finally {
                permit = undefined;
              }
            }
          : undefined,
    });
  };
  const begin = (s: Snapshot, event: Event) => {
    error = undefined;
    document.querySelector('[data-boundry-notice]')?.remove();
    const item = {
      ...s,
      types: new Set([event.type]),
      chain: true,
      timer: setTimeout(() => {
        if (pending !== item) return;
        clearPending();
        error = 'send_timeout';
        if (adapter.composer() === s.composer)
          warn({ decision: 'BLOCK', findings: [], reason: 'send_timeout' }, s.composer);
      }, 15000),
    };
    pending = item;
    last = { composer: s.composer, text: s.text, route: s.route, at: Date.now() };
    setTimeout(() => {
      item.chain = false;
    }, 0);
  };
  const intercept = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const c = adapter.composer();
    const stop = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    if (!c) {
      if (
        settings.enabled &&
        adapter.guard &&
        ((event.type === 'click' && target.closest(adapter.guard.send)) ||
          (event instanceof KeyboardEvent &&
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.isComposing &&
            event.keyCode !== 229 &&
            target.closest(adapter.guard.editor)))
      ) {
        stop();
        error = 'unavailable';
        // Still explain a sensitive draft: find the editor next to the control that was used.
        let editor = target.closest<HTMLElement>(adapter.guard.editor);
        for (let n = target.parentElement, i = 0; !editor && n && i < 10; n = n.parentElement, i++)
          editor = n.querySelector<HTMLElement>(adapter.guard.editor);
        const found = editor ? assessDemo(readComposer(editor), settings.terms) : undefined;
        if (found?.findings.length && !closeDialog) {
          report(found.decision === 'BLOCK' ? 'blocked' : 'warned', found.findings);
          closeDialog = showWarning({ ...found, decision: 'BLOCK' }, { close });
        }
      }
      return;
    }
    let uncertain = false;
    if (event instanceof KeyboardEvent) {
      if (
        event.key !== 'Enter' ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        !(target === c || c.contains(target))
      )
        return;
    } else if (event.type === 'click') {
      // A send-like button we cannot pin down as THE Send button is still checked for sensitive data.
      if (!adapter.isSend(target, c)) {
        if (!adapter.looksLikeSend?.(target, c)) return;
        uncertain = true;
      }
    } else if (event.type === 'submit') {
      if (!adapter.isSubmit(target, c)) return;
    } else return;
    const text = readComposer(c);
    // Never block silently: if the draft holds sensitive data, show the dialog even when the attempt
    // is stopped for another reason (settings loading, site busy, previous send still pending).
    const explain = () => {
      stop();
      const found = assessDemo(text, settings.terms);
      if (found.findings.length && !(review && matches(review))) warn(found, c);
    };
    if (!ready) return explain();
    if (!settings.enabled) return;
    if (uncertain) {
      if (assessDemo(text, settings.terms).findings.length) explain();
      return;
    }
    const attached = adapter.attachments(c);
    if (!text.trim() && !(attached && files === 'clean')) {
      stop();
      return;
    }
    if (adapter.unsupported() || adapter.sending(c)) return explain();
    if (pending) {
      if (
        matches(pending) &&
        pending.chain &&
        !pending.types.has(event.type) &&
        event.type !== 'keydown'
      ) {
        pending.types.add(event.type);
        return;
      }
      return explain();
    }
    if (
      last &&
      last.composer === c &&
      last.text === text &&
      last.route === location.href &&
      Date.now() - last.at < 750
    ) {
      stop();
      return;
    }
    const result: Assessment =
      attached && files !== 'clean'
        ? { decision: 'BLOCK', findings: [], reason: 'attachments' }
        : syncBlocked === text
          ? { decision: 'BLOCK', findings: [], reason: 'sync_error' }
          : assessDemo(text, settings.terms);
    if (result.decision === 'ALLOW' || (result.decision === 'WARN' && permit && matches(permit))) {
      permit = undefined;
      begin(snapshot(c), event);
      return;
    }
    stop();
    if (review && matches(review)) return;
    warn(result, c);
  };
  // Files are held until scanned, then re-delivered to the page only if they are clean or approved.
  const dispatchLater = (target: EventTarget | null, make: () => Event) => () => {
    const event = make();
    replayed.add(event);
    target?.dispatchEvent(event);
  };
  const withFiles = (list: File[]) => {
    const transfer = new DataTransfer();
    list.forEach((f) => transfer.items.add(f));
    return transfer;
  };
  const scanFiles = (event: Event): boolean => {
    if (replayed.has(event) || !ready || !settings.enabled || disposed) return false;
    const target = event.target;
    let list: File[];
    let deliver: () => void;
    let discard = () => {};
    if (target instanceof HTMLInputElement && target.type === 'file') {
      if (event.type === 'input') {
        // Native 'input' precedes 'change'; hold it so the page cannot read unscanned files.
        if ([...(target.files ?? [])].every(isTextFile)) event.stopImmediatePropagation();
        return true;
      }
      list = [...(target.files ?? [])];
      deliver = () => {
        dispatchLater(target, () => new Event('input', { bubbles: true, composed: true }))();
        dispatchLater(target, () => new Event('change', { bubbles: true }))();
      };
      discard = () => {
        target.value = '';
      };
    } else if (event instanceof DragEvent && event.type === 'drop') {
      list = [...(event.dataTransfer?.files ?? [])];
      const { clientX, clientY } = event;
      deliver = dispatchLater(
        target,
        () =>
          new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX,
            clientY,
            dataTransfer: withFiles(list),
          }),
      );
    } else if (event instanceof ClipboardEvent && event.type === 'paste') {
      list = [...(event.clipboardData?.files ?? [])];
      deliver = dispatchLater(
        target,
        () =>
          new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            composed: true,
            clipboardData: withFiles(list),
          }),
      );
    } else return false;
    if (!list.length) return false;
    if (!list.every(isTextFile)) {
      // ponytail: non-text files pass to the page but keep Send blocked until removed.
      files = 'unscanned';
      filesAt = Date.now();
      return true;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const accept = () => {
      if (files === 'none') files = 'clean';
      filesAt = Date.now();
      deliver();
    };
    const dialog = (result: Assessment) => {
      close();
      closeDialog = showWarning(result, {
        close: () => {
          close();
          discard();
        },
        proceed:
          result.decision === 'WARN'
            ? () => {
                close();
                report('sentAnyway', result.findings);
                accept();
              }
            : undefined,
        proceedLabel: 'attachAnyway',
      });
    };
    void Promise.all(list.map((f) => f.text()))
      .then((texts) => {
        if (disposed) return;
        const scanned = assessFile(texts.join('\n'), settings.terms);
        if (scanned.reason) {
          discard();
          dialog({ ...scanned, decision: 'BLOCK' });
        } else if (scanned.decision === 'ALLOW') accept();
        else if (scanned.decision === 'BLOCK') {
          discard();
          report('fileBlocked', scanned.findings);
          dialog({ ...scanned, reason: 'file_sensitive' });
        } else {
          report('warned', scanned.findings);
          dialog({ ...scanned, reason: 'file_review' });
        }
      })
      .catch(() => {
        discard();
        dialog({ decision: 'BLOCK', findings: [], reason: 'scan_error' });
      });
    return true;
  };
  const paste = (event: Event) => {
    if (scanFiles(event) || !(event instanceof ClipboardEvent)) return;
    const c = adapter.composer();
    const text = event.clipboardData?.getData('text/plain');
    if (!ready || !settings.enabled || !c || !text || !(event.target instanceof Node)) return;
    if (event.target !== c && !c.contains(event.target)) return;
    // Early heads-up only: the paste goes through and the send-time check still applies.
    const found = [...new Set(assessDemo(text, settings.terms).findings.map((f) => f.type))];
    if (found.length)
      showNotice(
        c,
        () =>
          `${t('pasted')}: ${found.map((type) => t(type as Parameters<typeof t>[0])).join(', ')}. ${t('pastedHint')}`,
        12_000,
      );
  };
  const badge = document.createElement('boundry-status');
  badge.setAttribute('data-boundry-version', VERSION);
  badge.setAttribute('data-boundry-site', adapter.name);
  const badgeRoot = badge.attachShadow({ mode: 'open' });
  const badgeLabel = document.createElement('div');
  badgeLabel.setAttribute('role', 'status');
  const badgeStyle = document.createElement('style');
  badgeStyle.textContent = `
    :host { all:initial; color-scheme:light; }
    .badge { position:fixed; bottom:8px; right:8px; z-index:2147483646; max-width:calc(100vw - 16px); background:#0086a8; color:#fff; border:1px solid #0086a8; border-radius:8px; padding:8px 12px; font:600 12px/1.4 'Boundry DM Sans',sans-serif; }
    ::selection { color:#fff; background:#004b60; text-shadow:none; }
  `;
  const badgeWrap = document.createElement('div');
  badgeWrap.className = 'badge';
  badgeWrap.append(badgeLabel);
  badgeRoot.append(badgeStyle, badgeWrap);
  document.documentElement.append(badge);
  const getStatus = () => {
    const composer = adapter.composer();
    return {
      ready,
      enabled: settings.enabled,
      composer: Boolean(composer),
      adapter: adapter.name,
      categories: CATEGORIES,
      state: !ready
        ? 'error'
        : !settings.enabled
          ? 'disabled'
          : !composer || adapter.unsupported()
            ? 'unsupported'
            : error
              ? 'error'
              : review
                ? 'review'
                : pending
                  ? 'pending'
                  : 'active',
      reason: error,
    };
  };
  const renderStatus = () => {
    const state = getStatus().state;
    // Keep the compact indicator in English and never claim protection when it is unavailable.
    const text =
      state === 'active'
        ? 'Boundry active'
        : state === 'disabled'
          ? 'Boundry paused'
          : state === 'review'
            ? 'Boundry review'
            : state === 'pending'
              ? 'Boundry waiting'
              : 'Boundry unavailable';
    badge.lang = 'en';
    if (badgeLabel.textContent !== text) badgeLabel.textContent = text;
  };
  const unlanguage = onLanguageChange(() => {
    renderStatus();
    const notice = document.querySelector('[data-boundry-notice]');
    if (notice && noticeCopy) notice.textContent = noticeCopy();
  });
  renderStatus();
  const check = () => {
    renderStatus();
    if (disposed) return;
    const notice = document.querySelector('[data-boundry-notice]');
    if (notice) {
      const c = adapter.composer();
      if (c && readComposer(c).trim()) noticeHadText = true;
      else if (noticeHadText) notice.remove();
    }
    if (review && !matches(review)) close();
    if (files !== 'none' && Date.now() - filesAt > 5000) {
      const c = adapter.composer();
      if (!c || !adapter.attachments(c)) files = 'none';
    }
    if (pending) {
      if (
        pending.route !== location.href ||
        adapter.composer() !== pending.composer ||
        !pending.composer.isConnected
      ) {
        clearPending();
      } else if (!readComposer(pending.composer).trim() || adapter.sending(pending.composer)) {
        clearPending();
      }
    }
  };
  const input = (event: Event) => {
    if (scanFiles(event)) return;
    syncBlocked = undefined;
    error = undefined;
    check();
  };
  const fileEvents: [string, (event: Event) => unknown][] = [
    ['change', scanFiles],
    ['drop', scanFiles],
    ['paste', paste],
    ['input', input],
  ];
  for (const event of ['keydown', 'click', 'submit'])
    window.addEventListener(event, intercept, true);
  for (const [event, fn] of fileEvents) window.addEventListener(event, fn, true);
  const observer = new MutationObserver(check);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  const timer = setInterval(check, 250);
  return {
    update(next: Settings) {
      close();
      clearPending();
      revision++;
      settings = next;
      ready = true;
      error = undefined;
    },
    dispose() {
      disposed = true;
      close();
      clearPending();
      clearInterval(timer);
      observer.disconnect();
      for (const [event, fn] of fileEvents) window.removeEventListener(event, fn, true);
      document.querySelector('[data-boundry-notice]')?.remove();
      badge.remove();
      unlanguage();
      for (const event of ['keydown', 'click', 'submit'])
        window.removeEventListener(event, intercept, true);
    },
    status: getStatus,
  };
}
