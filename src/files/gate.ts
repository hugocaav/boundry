import type { SensitiveFinding } from '../core/types';
import type { ActivityEvent } from '../activity';
import { inspectFile, sanitizedCopy } from './inspect';
import { LIMITS } from './limits';
import type { FileInspection } from './types';

/** One reviewed file plus, when it could be built and verified, its sanitized replacement. */
export interface ReviewItem extends FileInspection {
  sanitized?: File;
}
export interface GateDeps {
  /** False only when protection is switched off. While settings load, files are still inspected. */
  active(): boolean;
  terms(): readonly string[];
  notify(kind: 'checking' | 'clean' | 'busy' | 'done'): void;
  review(
    items: ReviewItem[],
    actions: { cancel(): void; sanitize?(): void; attachAnyway?(): void },
  ): void;
  report(event: ActivityEvent, findings: SensitiveFinding[]): void;
  /** Called immediately before approved files are handed to the page, and right after. */
  delivering(): void;
  delivered(): void;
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

  function start(list: File[], target: EventTarget | null, deliver: (files: File[]) => void) {
    if (busy) {
      deps.notify('busy');
      return;
    }
    busy = true;
    const id = ++attempt;
    const route = location.href;
    let settled = false;
    // Delivery is bound to this attempt: a newer attempt, navigation, removed target or switching
    // protection off since inspection began means nothing is delivered.
    const settle = (files: File[] = []) => {
      if (settled) return;
      settled = true;
      if (id === attempt) busy = false;
      const current =
        id === attempt &&
        location.href === route &&
        !(target instanceof Node && !target.isConnected) &&
        deps.active();
      if (current && files.length) {
        deps.delivering();
        deliver(files);
        deps.delivered();
      }
    };
    deps.notify('checking');
    void (async () => {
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
      else for (const f of list) items.push(await inspectFile(f, deps.terms()));
      if (id !== attempt) return;
      deps.notify('done');
      if (items.every((i) => i.status === 'clean' && i.scanComplete)) {
        settle(items.map((i) => i.file));
        deps.notify('clean');
        return;
      }
      for (const i of items) {
        if (
          !(i.status === 'clean' && i.scanComplete) &&
          i.text !== undefined &&
          i.status !== 'error'
        ) {
          const copy = sanitizedCopy(i, deps.terms());
          if (copy) i.sanitized = copy;
        }
        // One count per file: its original was withheld (blocked, uninspectable or only partly
        // inspected), or it is complete with review-level findings awaiting the user's choice.
        if (i.status === 'warning' && i.scanComplete) deps.report('warned', i.findings);
        else if (!(i.status === 'clean' && i.scanComplete)) deps.report('fileBlocked', i.findings);
      }
      const original = (i: ReviewItem) => i.status === 'clean' && i.scanComplete;
      const sanitize = items.some((i) => i.sanitized)
        ? () => {
            deps.report(
              'redacted',
              items.flatMap((i) => (i.sanitized ? i.findings : [])),
            );
            // Files that could neither be delivered as-is nor sanitized are dropped, never sent raw.
            settle(
              items.flatMap((i) => (original(i) ? [i.file] : i.sanitized ? [i.sanitized] : [])),
            );
          }
        : undefined;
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
      deps.review(items, { cancel: () => settle(), sanitize, attachAnyway });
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
        start(list, target, (files) => {
          target.files = transfer(files).files;
          replay(target, new Event('input', { bubbles: true, composed: true }));
          replay(target, new Event('change', { bubbles: true }));
        });
        return true;
      }
      if (event instanceof DragEvent && event.type === 'drop') {
        const list = [...(event.dataTransfer?.files ?? [])];
        if (!list.length || !deps.active()) return false;
        stop(event);
        const text = strings(event.dataTransfer);
        const { clientX, clientY, screenX, screenY } = event;
        start(list, target, (files) =>
          replay(
            target!,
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
          ),
        );
        return true;
      }
      if (event instanceof ClipboardEvent && event.type === 'paste') {
        const list = [...(event.clipboardData?.files ?? [])];
        if (!list.length || !deps.active()) return false;
        stop(event);
        const text = strings(event.clipboardData);
        start(list, target, (files) =>
          replay(
            target!,
            new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              composed: true,
              clipboardData: transfer(files, text),
            }),
          ),
        );
        return true;
      }
      return false;
    },
    /** Abandon any in-flight attempt (settings change, page teardown): nothing is delivered. */
    reset() {
      attempt++;
      busy = false;
    },
  };
}
