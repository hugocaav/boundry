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
import { isolatedCopy, isolatedInspect } from './files/isolate';
import { buildSanitizationReceipt } from './receipts';
import { SessionVault } from './vault/session-vault';
import { createLiveUnmasker } from './vault/unmask';

export const VERSION = '1.0.0';
type Snapshot = { composer: Composer; text: string; route: string; revision: number };
export function installProtection(adapter: SiteAdapter, initial: Settings) {
  let settings = initial,
    ready = false,
    disposed = false,
    revision = 0;
  const vault = new SessionVault();
  const unmasker = createLiveUnmasker(
    vault,
    () => adapter.responseContainers?.() ?? [],
    () => t('vaultTooltip'),
  );
  const assess = (text: string) => assessDemo(text, settings.terms, settings.packs ?? []);
  let review: Snapshot | undefined,
    closeDialog: (() => void) | undefined,
    permit: Snapshot | undefined;
  let pending:
    | (Snapshot & { types: Set<string>; chain: boolean; timer: ReturnType<typeof setTimeout> })
    | undefined;
  let last: { composer: Composer; text: string; route: string; at: number } | undefined;
  let error: Assessment['reason'] | undefined;
  let syncBlocked: string | undefined;
  // Attachment approval follows identity, not counts or timing. A gate delivery (for this composer,
  // route and settings revision) holds one slot per delivered file. An attachment indicator is
  // approved only when it appeared after that delivery, names one of its files, and takes that
  // file's slot: one indicator (with whatever sits inside it) per delivered file. A slot whose
  // indicator disappears is spent. Anything else (a cloud-drive pick, a same-count swap, an
  // indicator that names no delivered file) blocks the recognized Send paths with an explanation.
  interface Slot {
    name: string;
    el?: Element;
    spent: boolean;
  }
  interface Delivery {
    composer: Composer;
    route: string;
    revision: number;
    before: Set<Element>;
    slots: Slot[];
  }
  let deliveries: Delivery[] = [];
  let indicatorsBefore = new Set<Element>();
  const indicators = (c: Composer) => adapter.attachmentElements?.(c) ?? null;
  const chipCount = (c: Composer) =>
    indicators(c)?.length ?? adapter.attachmentCount?.(c) ?? (adapter.attachments(c) ? 1 : 0);
  const label = (el: Element) =>
    [el.getAttribute('aria-label'), el.getAttribute('title'), el.textContent].join(' ');
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The whole file name, not part of a longer one ("notes.txt" is not "drive-notes.txt").
  const names = (text: string, name: string) =>
    new RegExp(`(?<![\\p{L}\\p{N}_.-])${escape(name)}(?![\\p{L}\\p{N}_.-])`, 'u').test(text);
  const reconcile = () => {
    const c = adapter.composer();
    deliveries = deliveries.filter(
      (d) => d.composer === c && d.route === location.href && d.revision === revision,
    );
    for (const d of deliveries)
      for (const s of d.slots)
        if (s.el && (!s.el.isConnected || !names(label(s.el), s.name))) {
          s.el = undefined;
          s.spent = true;
        }
    const els = c ? indicators(c) : null;
    if (!els) return;
    const taken = new Set(deliveries.flatMap((d) => d.slots.map((s) => s.el)));
    const fresh = els.filter((e) => !els.some((o) => o !== e && o.contains(e)) && !taken.has(e));
    // A name is only an identity when it is unambiguous: if more new indicators carry a delivered
    // name than that delivery has free slots for it (e.g. a same-named cloud-drive pick arrived
    // with it), no indicator can be told apart, so those slots are spent and Send stays blocked
    // until the user re-attaches through the check.
    for (const d of deliveries)
      for (const s of d.slots) {
        if (s.el || s.spent) continue;
        const free = d.slots.filter((o) => !o.el && !o.spent && o.name === s.name).length;
        const candidates = fresh.filter((el) => !d.before.has(el) && names(label(el), s.name));
        if (candidates.length > free)
          for (const o of d.slots) if (!o.el && o.name === s.name) o.spent = true;
      }
    for (const el of fresh) {
      for (const d of deliveries) {
        if (d.before.has(el)) continue;
        const slot = d.slots.find((s) => !s.el && !s.spent && names(label(el), s.name));
        if (slot) {
          slot.el = el;
          break;
        }
      }
    }
  };
  /** True when nothing is attached, or every indicator is identified as a delivered file. */
  const attachmentsApproved = (c: Composer) => {
    const els = indicators(c);
    // Without identifiable indicators only "nothing attached" can be approved.
    if (!els) return chipCount(c) === 0;
    if (!els.length) return true;
    reconcile();
    const owned = deliveries.flatMap((d) => d.slots.flatMap((s) => (s.el ? [s.el] : [])));
    return els.every((el) => owned.some((o) => o === el || o.contains(el)));
  };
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
    try {
      void browser.runtime
        .sendMessage({ type: 'boundry-activity', event, categories })
        .catch(() => {
          /* Counts are best-effort; protection never waits for them. */
        });
    } catch {
      /* Throws synchronously once Boundry was reloaded under this page: still show the review. */
    }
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
    const applyRedaction = (useVault: boolean) => {
      if (!matches(original)) {
        close();
        return;
      }
      const fresh = assess(readComposer(c));
      if (fresh.reason) {
        close();
        warn(fresh, c);
        return;
      }
      const sanitized = useVault
        ? vault.redactText(readComposer(c), fresh.findings)
        : redact(readComposer(c), fresh.findings);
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
    };
    closeDialog = showWarning(result, {
      close,
      edit: () => {
        close();
        if (c.isConnected) c.focus();
      },
      redact: result.reason ? undefined : () => applyRedaction(Boolean(settings.vaultEnabled)),
      redactVault:
        result.reason || settings.vaultEnabled || settings.locked?.vaultEnabled
          ? undefined
          : () => applyRedaction(true),
      proceed:
        result.decision === 'WARN' && !result.reason
          ? () => {
              if (
                !matches(original) ||
                assess(readComposer(c)).decision !== 'WARN' ||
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
        const found = editor ? assess(readComposer(editor)) : undefined;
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
      const found = assess(text);
      if (found.findings.length && !(review && matches(review))) warn(found, c);
    };
    if (!ready) return explain();
    if (!settings.enabled) return;
    if (uncertain) {
      // A send-like control we cannot single out: unknown attachments still block it.
      if (chipCount(c) > 0 && !attachmentsApproved(c)) {
        stop();
        if (!(review && matches(review)))
          warn({ decision: 'BLOCK', findings: [], reason: 'attachments' }, c);
        return;
      }
      if (assess(text).findings.length) explain();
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
          : assess(text);
    if (result.decision === 'ALLOW' || (result.decision === 'WARN' && permit && matches(permit))) {
      permit = undefined;
      begin(snapshot(c), event);
      return;
    }
    stop();
    if (review && matches(review)) return;
    warn(result, c);
  };
  type Key = Parameters<typeof t>[0];
  /** What this file's review means for delivery: which copy goes, in what form, or nothing. */
  const copyLine = (item: ReviewItem): string[] => {
    if (item.status === 'clean' && item.scanComplete) return [t('copyOriginal')];
    const kind = t(`fmt_${item.format}` as Key) ?? item.format;
    if (item.copy) {
      const { file, format, fidelity, changes } = item.copy;
      return [
        `${t('copyAttaches')} ${file.name} (${t(`fmt_${format}` as Key)}, ${t(`fid_${fidelity}` as Key)})`,
        ...changes.map((c) => t(`change_${c}` as Key)),
      ];
    }
    if (item.text === undefined) return [t('copyNotAttached')];
    const why = item.copyLimit
      ? `${t('copyNone').replace('{format}', kind)}: ${t(`limit_${item.copyLimit}` as Key)}`
      : '';
    return [
      why,
      item.textCopy
        ? t('copyTextOnly').replace('{name}', item.textCopy.name)
        : t('copyNotAttached'),
    ];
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
              : t(item.scanComplete ? 'fileNoFindings' : 'fileNoFindingsPartial'),
            item.findings.some((f) => f.origin === 'name') ? t('fileNameSensitive') : '',
            item.scanComplete ? '' : reason,
            ...copyLine(item),
          ];
    return `${item.name}: ${parts.filter(Boolean).join(' · ')}`;
  };
  // A file picked at document_start must use the first effective policy, never defaults.
  let releaseSettings!: () => void;
  const settingsReady = new Promise<void>((resolve) => {
    releaseSettings = resolve;
  });
  const gate = createAttachmentGate({
    settingsReady,
    active: () => !disposed && (!ready || settings.enabled),
    terms: () => settings.terms,
    copy: isolatedCopy,
    inspect: isolatedInspect,
    report,
    delivering: () => {
      // Indicators already present can never be approved by this delivery.
      const c = adapter.composer();
      indicatorsBefore = new Set(c ? (indicators(c) ?? []) : []);
    },
    delivered: (files) => {
      const c = adapter.composer();
      if (!c) return; // no recognized composer: nothing to approve, sends are guarded anyway
      reconcile();
      deliveries.push({
        composer: c,
        route: location.href,
        revision,
        before: indicatorsBefore,
        slots: files.map((f) => ({ name: f.name, spent: false })),
      });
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
      const native = items.some((i) => i.copy);
      const text = items.some((i) => !i.copy && i.textCopy);
      closeDialog = showWarning(
        { decision: blocked ? 'BLOCK' : 'WARN', findings: [], reason },
        {
          close,
          sanitize: act(actions.sanitize),
          textOnly: act(actions.textOnly),
          textOnlyLabel: native ? 'attachWithText' : 'attachTextCopy',
          sanitizeNotes: [
            ...(native ? (['fileCopyNote'] as const) : []),
            ...(text ? (['fileSanitizedNote'] as const) : []),
          ],
          exportReceipt:
            native || text
              ? () => {
                  void buildSanitizationReceipt(items, {
                    version: VERSION,
                    site: adapter.name,
                    terms: settings.terms,
                  }).then((receipt) => {
                    const url = URL.createObjectURL(
                      new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }),
                    );
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `boundry-receipt-${new Date().toISOString().slice(0, 10)}.json`;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    showNotice(adapter.composer(), () => t('receiptExported'), 5_000);
                  });
                }
              : undefined,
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
    const found = [...new Set(assess(text).findings.map((f) => f.type))];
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
    .badge { position:fixed; bottom:8px; right:8px; z-index:2147483646; max-width:calc(100vw - 16px); background:#0086a8; color:#fff; border:1px solid #0086a8; border-radius:8px; padding:8px 12px; font:600 12px/1.4 'Boundry DM Sans',sans-serif; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .vault-bar { display:inline-flex; align-items:center; gap:6px; border-left:1px solid rgba(255,255,255,.35); padding-left:8px; font-weight:500; font-size:11px; }
    .vault-bar[hidden] { display:none; }
    .vault-btn { border:1px solid rgba(255,255,255,.45); background:rgba(255,255,255,.14); color:#fff; border-radius:5px; padding:2px 6px; font:600 11px 'Boundry DM Sans',sans-serif; cursor:pointer; }
    .vault-btn:hover { background:rgba(255,255,255,.26); }
    ::selection { color:#fff; background:#004b60; text-shadow:none; }
  `;
  const badgeWrap = document.createElement('div');
  badgeWrap.className = 'badge';
  const vaultBar = document.createElement('div');
  vaultBar.className = 'vault-bar';
  vaultBar.hidden = true;
  const vaultToggleBtn = document.createElement('button');
  vaultToggleBtn.type = 'button';
  vaultToggleBtn.className = 'vault-btn';
  vaultToggleBtn.setAttribute('data-boundry-vault-toggle', '');
  vaultToggleBtn.addEventListener('click', () => {
    unmasker.setRevealed(!unmasker.isRevealed());
    renderVault();
  });
  const vaultClearBtn = document.createElement('button');
  vaultClearBtn.type = 'button';
  vaultClearBtn.className = 'vault-btn';
  vaultClearBtn.setAttribute('data-boundry-vault-clear', '');
  vaultClearBtn.addEventListener('click', () => {
    unmasker.clear();
    renderVault();
  });
  vaultBar.append(vaultToggleBtn, vaultClearBtn);
  const renderVault = () => {
    const count = vault.size();
    if (count === 0) {
      vaultBar.remove();
      return;
    }
    vaultBar.hidden = false;
    vaultToggleBtn.textContent = `${unmasker.isRevealed() ? t('vaultShowPlaceholders') : t('vaultShowReal')} (${count})`;
    vaultClearBtn.textContent = t('vaultClear');
    if (!vaultBar.isConnected) badgeWrap.append(vaultBar);
  };
  const unvaultBadge = vault.onChange(renderVault);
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
    renderVault();
    unmasker.scan();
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
      if (ready || !next.enabled) gate.reset();
      close();
      clearPending();
      if (!next.enabled || (next.locked?.vaultEnabled && !next.vaultEnabled)) unmasker.clear();
      revision++;
      settings = next;
      ready = true;
      releaseSettings();
      error = undefined;
      renderVault();
    },
    dispose() {
      disposed = true;
      gate.reset();
      releaseSettings();
      close();
      clearPending();
      unmasker.dispose();
      unvaultBadge();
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
