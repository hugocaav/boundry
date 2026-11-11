import { browser } from 'wxt/browser';
import { assessDemo, CATEGORIES } from './profile';
import { redact } from './core/redactor';
import { readComposer, writeComposer, type SiteAdapter, type Composer } from './adapters';
import { showWarning } from './ui/dialog';
import type { Assessment, SensitiveFinding } from './core/types';
import type { Settings } from './settings';
import type { ActivityEvent } from './activity';
import { onLanguageChange, t } from './i18n';
import { createAttachmentGate, type ReviewItem } from './files/gate';

export const VERSION = '0.4.4';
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
  // Attachment approval. A gate delivery approves the attachment indicators it produces, for
  // this composer, route and settings revision only. While the delivery's indicators are still
  // appearing ("open"), the ceiling follows the count; once the count has been stable it is fixed.
  // Later the ceiling only goes down (removals), so an indicator that appears without a delivery
  // (a cloud-drive picker, a paste the gate did not see) exceeds it and blocks Send.
  let approval:
    | {
        composer: Composer;
        route: string;
        revision: number;
        ceiling: number;
        open: boolean;
        openedAt: number;
        stableAt: number;
        last: number;
        tainted: boolean;
      }
    | undefined;
  const chipCount = (c: Composer) =>
    adapter.attachmentCount?.(c) ?? (adapter.attachments(c) ? 1 : 0);
  const reconcile = () => {
    if (!approval) return;
    const c = adapter.composer();
    if (
      c !== approval.composer ||
      approval.route !== location.href ||
      approval.revision !== revision
    ) {
      approval = undefined;
      return;
    }
    const n = chipCount(c);
    const now = Date.now();
    if (approval.open) {
      if (n !== approval.last) {
        approval.last = n;
        approval.stableAt = now;
      }
      approval.ceiling = n;
      // Closed once indicators exist and stopped changing, or when none ever appeared.
      if ((n > 0 && now - approval.stableAt >= 1500) || now - approval.openedAt >= 10_000)
        approval.open = false;
    } else {
      if (n < approval.ceiling) approval.ceiling = n;
      if (n === 0) approval = undefined;
    }
  };
  /** True when nothing is attached, or every indicator is covered by a current approval. */
  const attachmentsApproved = (c: Composer) => {
    const n = chipCount(c);
    if (!n) return true;
    reconcile();
    return Boolean(approval && !approval.tainted && n <= approval.ceiling);
  };
  let foreignBefore = false;
  // While a file review dialog is open (badge and popup show "review").
  let fileReview = false;
  // A file review dialog cancels its attempt whenever it is closed without an action.
  let onDialogClosed: (() => void) | undefined;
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
  const showNotice = (c: Composer | null, copy: () => string, timeout: number) => {
    document.querySelector('[data-boundry-notice]')?.remove();
    const notice = document.createElement('div');
    notice.setAttribute('data-boundry-notice', '');
    notice.setAttribute('role', 'status');
    notice.textContent = copy();
    noticeCopy = copy;
    noticeHadText = false;
    noticeAnchor = c;
    notice.style.cssText = `position:fixed;z-index:2147483646;box-sizing:border-box;font:500 12px/1.4 'Boundry DM Sans',sans-serif;color:#fff;background:#0086a8;padding:6px 10px;border-radius:6px;box-shadow:0 2px 8px #0003;pointer-events:none`;
    document.documentElement.append(notice);
    placeNotice(notice);
    setTimeout(() => notice.remove(), timeout);
  };
  // Float above the whole message box (not the editor inside it, which scrolls and grows), and
  // follow it as it resizes. Without a recognized composer, float near the bottom of the window.
  let noticeAnchor: Composer | null = null;
  const placeNotice = (notice: HTMLElement) => {
    const frame = noticeAnchor?.isConnected
      ? (adapter.frame?.(noticeAnchor) ?? noticeAnchor)
      : null;
    const box = frame?.getBoundingClientRect() ?? {
      left: Math.max(8, innerWidth / 2 - 220),
      width: 440,
      top: innerHeight - 96,
      bottom: innerHeight - 96,
    };
    notice.style.left = `${Math.max(8, box.left)}px`;
    notice.style.maxWidth = `min(${Math.max(160, box.width)}px, calc(100vw - 16px))`;
    const above = box.top - notice.offsetHeight - 8;
    notice.style.top = `${above >= 8 ? above : Math.max(8, Math.min(box.bottom + 8, innerHeight - notice.offsetHeight - 8))}px`;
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
    const cancelled = onDialogClosed;
    closeDialog = undefined;
    onDialogClosed = undefined;
    fileReview = false;
    review = undefined;
    permit = undefined;
    fn?.();
    cancelled?.();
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
                !attachmentsApproved(c)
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
    const attached = chipCount(c) > 0;
    const approved = attachmentsApproved(c);
    if (!text.trim() && !(attached && approved)) {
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
      attached && !approved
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
  const describe = (item: ReviewItem) => {
    const counts = new Map<string, number>();
    for (const f of item.findings) counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
    const found = [...counts]
      .map(([type, n]) => `${t(type as Parameters<typeof t>[0])} (${n})`)
      .join(', ');
    const reason = item.reason ? t(`fileReason_${item.reason}` as Parameters<typeof t>[0]) : '';
    const parts =
      item.status === 'unscannable' || item.status === 'error'
        ? [t('fileNotInspected'), reason]
        : [
            found
              ? `${item.findings.length} ${t(item.findings.length === 1 ? 'fileFinding' : 'fileFindings')}: ${found}`
              : t('fileNoFindings'),
            item.findings.some((f) => f.origin === 'name') ? t('fileNameSensitive') : '',
            item.scanComplete ? '' : reason,
            (item.status !== 'clean' || !item.scanComplete) &&
            !item.sanitized &&
            item.text !== undefined
              ? t('fileReason_sanitize_failed')
              : '',
          ];
    return `${item.name}: ${parts.filter(Boolean).join(' · ')}`;
  };
  const gate = createAttachmentGate({
    active: () => !disposed && (!ready || settings.enabled),
    terms: () => settings.terms,
    report,
    delivering: () => {
      // Indicators present before this delivery that no approval covers stay unapproved after it.
      const c = adapter.composer();
      reconcile();
      foreignBefore = Boolean(
        c && chipCount(c) > (approval && !approval.tainted ? approval.ceiling : 0),
      );
    },
    delivered: () => {
      const c = adapter.composer();
      if (!c) return; // no recognized composer: nothing to approve, sends are guarded anyway
      const n = chipCount(c);
      const now = Date.now();
      const foreign = foreignBefore;
      approval = {
        composer: c,
        route: location.href,
        revision,
        ceiling: n,
        open: true,
        openedAt: now,
        stableAt: now,
        last: n,
        tainted: foreign || Boolean(approval?.tainted),
      };
    },
    notify: (kind) => {
      const c = adapter.composer();
      if (kind === 'done') document.querySelector('[data-boundry-notice]')?.remove();
      else if (kind === 'checking') showNotice(c, () => t('fileChecking'), 30_000);
      else showNotice(c, () => t(kind === 'clean' ? 'fileClean' : 'fileBusy'), 5_000);
    },
    review: (items, actions) => {
      close();
      const findings = items.some((i) => i.findings.length);
      const failed = items.some((i) => i.status === 'unscannable' || i.status === 'error');
      const blocked = failed || items.some((i) => i.status === 'blocked' || !i.scanComplete);
      const reason = findings
        ? blocked
          ? 'file_sensitive'
          : 'file_review'
        : failed
          ? 'file_unscannable'
          : 'file_incomplete';
      // An action consumes the attempt; closing the dialog any other way cancels it.
      const act = (fn?: () => void) =>
        fn &&
        (() => {
          onDialogClosed = undefined;
          close();
          fn();
        });
      closeDialog = showWarning(
        { decision: blocked ? 'BLOCK' : 'WARN', findings: [], reason },
        {
          close,
          sanitize: act(actions.sanitize),
          proceed: act(actions.attachAnyway),
          proceedLabel: 'attachAnyway',
        },
        items.map((item) => () => describe(item)),
      );
      onDialogClosed = actions.cancel;
      fileReview = true;
    },
  });
  const paste = (event: Event) => {
    if (gate.handle(event) || !(event instanceof ClipboardEvent)) return;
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
  // A draft exists but the site's Send control is not recognized (e.g. a localized label): Enter is
  // still checked, clicks on that control cannot be, so the page must not read as protected.
  const sendUnknown = (c: Composer) =>
    Boolean(readComposer(c).trim()) && !adapter.sending(c) && !adapter.sendButton(c);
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
          : !composer || adapter.unsupported() || sendUnknown(composer)
            ? 'unsupported'
            : error
              ? 'error'
              : review || fileReview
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
    const notice = document.querySelector<HTMLElement>('[data-boundry-notice]');
    if (notice) {
      const c = adapter.composer();
      if (c && readComposer(c).trim()) noticeHadText = true;
      else if (noticeHadText) notice.remove();
      if (notice.isConnected) placeNotice(notice); // the box grows as pasted text lands
    }
    if (review && !matches(review)) close();
    reconcile();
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
    if (gate.handle(event)) return;
    syncBlocked = undefined;
    error = undefined;
    check();
  };
  const fileEvents: [string, (event: Event) => unknown][] = [
    ['change', (event) => gate.handle(event)],
    ['drop', (event) => gate.handle(event)],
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
      gate.reset();
      close();
      clearPending();
      revision++;
      settings = next;
      ready = true;
      error = undefined;
    },
    dispose() {
      disposed = true;
      gate.reset();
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
