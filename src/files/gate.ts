import type { SensitiveFinding } from '../core/types';
import type { ActivityEvent } from '../activity';
import type { CopyLimit, NativeCopy } from './copy';
import { inspectFile, nativeCopy, sanitizedCopy } from './inspect';
import { LIMITS } from './limits';
import type { FileInspection } from './types';

/** One reviewed file plus what could replace it: a verified same-format copy, or else a
 * text-only rendition, which is only ever delivered by its own explicitly labelled action. */
export interface ReviewItem extends FileInspection {
  copy?: NativeCopy;
  /** Why there is no same-format copy. */
  copyLimit?: CopyLimit;
  textCopy?: File;
}
export interface ReviewActions {
  cancel(): void;
  /** Clean originals plus same-format copies; files without one are left out. */
  sanitize?(): void;
  /** As sanitize, plus text-only copies for files that have no same-format copy. */
  textOnly?(): void;
  attachAnyway?(): void;
}
export interface GateDeps {
  /** False only when protection is switched off. Files remain quarantined while settings load. */
  active(): boolean;
  settingsReady: Promise<void>;
  terms(): readonly string[];
  notify(kind: 'checking' | 'clean' | 'busy' | 'done'): void;
  review(items: ReviewItem[], actions: ReviewActions): void;
  /** Inspects one file (in an isolated, terminable context in the extension); in-page otherwise. */
  inspect?(file: File, terms: readonly string[], signal: AbortSignal): Promise<FileInspection>;
  /** Builds a verified copy (in an isolated, terminable context in the extension). */
  copy?(
    item: FileInspection,
    terms: readonly string[],
    signal: AbortSignal,
  ): ReturnType<typeof nativeCopy>;
  report(event: ActivityEvent, findings: SensitiveFinding[]): void;
  /** Called immediately before approved files are handed to the page, and right after. */
  delivering(files: File[]): void;
  delivered(files: File[]): void;
}

/**
 * Attachment quarantine. Files arriving through the file picker, drag-and-drop or clipboard are
 * taken out of the event (and out of the <input>) before any page listener runs. Only in-memory
 * copies of approved bytes are re-delivered: clean originals, WARN originals the user approved, or
 * verified sanitized copies. Blocked, unscannable and pending files never reach the page.
 */
export function createAttachmentGate(deps: GateDeps) {
  const replayed = new WeakSet<Event>();
  const held = new WeakSet<HTMLInputElement>(); // inputs whose 'change' follows a quarantined 'input'
  let busy = false;
  let attempt = 0;
  let abort = new AbortController(); // cancels the current attempt's isolated copy jobs
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const strings = (data: DataTransfer | null | undefined) =>
    // Text flavours of a mixed drop/paste must be copied now: the DataTransfer locks after dispatch.
    (data?.types ?? [])
      .filter((type) => type !== 'Files')
      .map((type) => [type, data!.getData(type)] as const);
  const transfer = (files: File[], text: (readonly [string, string])[] = []) => {
    const data = new DataTransfer();
    for (const f of files) data.items.add(f);
    for (const [type, value] of text) data.setData(type, value);
    return data;
  };
  const replay = (target: EventTarget, event: Event) => {
    replayed.add(event);
    target.dispatchEvent(event);
  };
  /** Tell host apps (ChatGPT/Claude/Gemini) that the drag ended so fullscreen drop overlays close. */
  const dismissDragOverlay = (target: EventTarget | null) => {
    const host =
      target instanceof Node && target.isConnected
        ? target
        : typeof document !== 'undefined'
          ? (document.body ?? document.documentElement)
          : null;
    if (!host) return;
    const emit = (type: string, withEmptyTransfer = false) => {
      try {
        const ev = withEmptyTransfer
          ? new DragEvent(type, {
              bubbles: true,
              cancelable: true,
              composed: true,
              dataTransfer: new DataTransfer(),
            })
          : new DragEvent(type, { bubbles: true, cancelable: true, composed: true });
        replay(host, ev);
      } catch {
        try {
          replay(host, new Event(type, { bubbles: true, cancelable: true, composed: true }));
        } catch {
          /* ignore restricted environments */
        }
      }
    };
    // Empty drop resets react-dropzone / ChatGPT's "Add anything" overlay without attaching files;
    // dragleave + dragend reset standard drag-counter overlays on Claude & Gemini.
    emit('drop', true);
    emit('dragleave');
    emit('dragend');
  };

  const liveFallbackTarget = (kind: 'input' | 'drop' | 'paste'): EventTarget | null => {
    if (typeof document === 'undefined') return null;
    if (kind === 'input') {
      const existing = document.querySelector<HTMLInputElement>('input[type="file"]');
      if (existing?.isConnected) return existing;
    }
    return (
      document.querySelector(
        'input-container, rich-textarea .ql-editor, rich-textarea, [data-composer-body], .input-area, .ProseMirror[contenteditable="true"], #prompt-textarea, [contenteditable="true"], textarea, main',
      ) ?? document.body
    );
  };

  function start(
    list: File[],
    target: EventTarget | null,
    deliver: (files: File[]) => void,
    rebindable = false,
  ) {
    if (busy) {
      deps.notify('busy');
      return;
    }
    busy = true;
    const id = ++attempt;
    abort = new AbortController();
    const signal = abort.signal;
    const route = location.href;
    let settled = false;
    // Delivery is bound to this attempt: a newer attempt, navigation, removed target (unless a
    // transient drop overlay or dynamic file input can safely rebind on the same route) or
    // switching protection off since inspection began means nothing is delivered.
    const settle = (files: File[] = []) => {
      if (settled) return;
      settled = true;
      if (id === attempt) busy = false;
      const current =
        id === attempt &&
        location.href === route &&
        (rebindable || !(target instanceof Node && !target.isConnected)) &&
        deps.active();
      if (current && files.length) {
        deps.delivering(files);
        deliver(files);
        deps.delivered(files);
      }
    };
    deps.notify('checking');
    void (async () => {
      await deps.settingsReady;
      if (id !== attempt || !deps.active() || location.href !== route) return settle();
      const items: ReviewItem[] = [];
      if (list.length > LIMITS.maxFiles)
        for (const f of list)
          items.push({
            name: f.name,
            file: f,
            format: 'unknown',
            status: 'unscannable',
            reason: 'too_many',
            scanComplete: false,
            findings: [],
          });
      else
        for (const f of list) {
          items.push(
            await (deps.inspect
              ? deps.inspect(f, deps.terms(), signal)
              : inspectFile(f, deps.terms())),
          );
          if (id !== attempt) return;
        }
      if (id !== attempt) return;
      const original = (i: ReviewItem) => i.status === 'clean' && i.scanComplete;
      if (items.every(original)) {
        deps.notify('done');
        settle(items.map((i) => i.file));
        deps.notify('clean');
        return;
      }
      for (const i of items) {
        if (original(i) || i.text === undefined || i.status === 'error') continue;
        // A verified same-format copy first; a text-only rendition only when there is none.
        const r = await (deps.copy ?? nativeCopy)(i, deps.terms(), signal);
        if (id !== attempt) return;
        if ('copy' in r) i.copy = r.copy;
        else {
          i.copyLimit = r.limit;
          const text = sanitizedCopy(i, deps.terms());
          if (text) i.textCopy = text;
        }
      }
      if (id !== attempt) return;
      deps.notify('done');
      for (const i of items) {
        // One count per file: its original was withheld (blocked, uninspectable or only partly
        // inspected), or it is complete with review-level findings awaiting the user's choice.
        if (i.status === 'warning' && i.scanComplete) deps.report('warned', i.findings);
        else if (!original(i)) deps.report('fileBlocked', i.findings);
      }
      // Each action delivers exactly what the review lists for it; files with no copy for that
      // action are left out, never sent raw.
      const deliverWith = (text: boolean) => () => {
        const copies = items.filter((i) => i.copy || (text && i.textCopy));
        deps.report(
          'redacted',
          copies.flatMap((i) => i.findings),
        );
        settle(
          items.flatMap((i) =>
            original(i)
              ? [i.file]
              : i.copy
                ? [i.copy.file]
                : text && i.textCopy
                  ? [i.textCopy]
                  : [],
          ),
        );
      };
      const sanitize = items.some((i) => i.copy) ? deliverWith(false) : undefined;
      const textOnly = items.some((i) => !i.copy && i.textCopy) ? deliverWith(true) : undefined;
      // Originals with findings may go only when every finding is review-level and the whole file
      // was inspected; BLOCK findings, partial or failed inspection never offer "attach anyway".
      const attachAnyway = items.every(
        (i) => i.scanComplete && (i.status === 'clean' || i.status === 'warning'),
      )
        ? () => {
            deps.report(
              'sentAnyway',
              items.flatMap((i) => i.findings),
            );
            settle(items.map((i) => i.file));
          }
        : undefined;
      deps.review(items, {
        cancel: () => {
          dismissDragOverlay(target);
          settle();
        },
        sanitize,
        textOnly,
        attachAnyway,
      });
    })().catch(() => settle());
  }

  return {
    /** True when the event carried files; it has then been quarantined (or was our own replay). */
    handle(event: Event): boolean {
      if (replayed.has(event)) return false;
      const target = event.target;
      if (
        target instanceof HTMLInputElement &&
        target.type === 'file' &&
        (event.type === 'input' || event.type === 'change')
      ) {
        const list = [...(target.files ?? [])];
        if (!list.length) {
          if (!held.has(target)) return false;
          held.delete(target); // the 'change' that follows our quarantined 'input'
          stop(event);
          return true;
        }
        if (!deps.active()) return false;
        stop(event);
        if (event.type === 'input') held.add(target);
        target.value = ''; // the original must not stay readable in the input while it is inspected
        start(
          list,
          target,
          (files) => {
            if (target.isConnected) {
              target.files = transfer(files).files;
              replay(target, new Event('input', { bubbles: true, composed: true }));
              replay(target, new Event('change', { bubbles: true }));
              return;
            }
            const fallback = liveFallbackTarget('input');
            if (fallback instanceof HTMLInputElement && fallback.type === 'file') {
              fallback.files = transfer(files).files;
              replay(fallback, new Event('input', { bubbles: true, composed: true }));
              replay(fallback, new Event('change', { bubbles: true }));
            } else if (fallback) {
              replay(
                fallback,
                new ClipboardEvent('paste', {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  clipboardData: transfer(files),
                }),
              );
            }
          },
          true,
        );
        return true;
      }
      if (event instanceof DragEvent && event.type === 'drop') {
        const list = [...(event.dataTransfer?.files ?? [])];
        if (!list.length || !deps.active()) return false;
        stop(event);
        dismissDragOverlay(target);
        const text = strings(event.dataTransfer);
        const { clientX, clientY, screenX, screenY } = event;
        start(
          list,
          target,
          (files) => {
            const dest =
              target instanceof Node && target.isConnected ? target : liveFallbackTarget('drop');
            if (!dest) return;
            replay(
              dest,
              new DragEvent('drop', {
                bubbles: true,
                cancelable: true,
                composed: true,
                clientX,
                clientY,
                screenX,
                screenY,
                dataTransfer: transfer(files, text),
              }),
            );
          },
          true,
        );
        return true;
      }
      if (event instanceof ClipboardEvent && event.type === 'paste') {
        const list = [...(event.clipboardData?.files ?? [])];
        if (!list.length || !deps.active()) return false;
        stop(event);
        const text = strings(event.clipboardData);
        start(
          list,
          target,
          (files) => {
            const dest =
              target instanceof Node && target.isConnected ? target : liveFallbackTarget('paste');
            if (!dest) return;
            replay(
              dest,
              new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                composed: true,
                clipboardData: transfer(files, text),
              }),
            );
          },
          true,
        );
        return true;
      }
      return false;
    },
    /** Abandon any in-flight attempt (settings change, page teardown): nothing is delivered. */
    reset() {
      abort.abort();
      attempt++;
      busy = false;
    },
  };
}
