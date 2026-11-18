import { browser } from 'wxt/browser';
import type { CopyLimit, NativeCopy } from './copy';
import { inspectFile } from './inspect';
import { LIMITS } from './limits';
import {
  COPY_TIMEOUT_MS,
  INSPECT_TIMEOUT_MS,
  fromBase64,
  toBase64,
  type CopyRequest,
  type CopyResponse,
  type Inspected,
} from './protocol';
import type { FileInspection, FileStatus } from './types';

/**
 * Inspection and copies run in a dedicated Worker inside the extension's offscreen document,
 * never on the AI site's page: the worker is terminated on timeout or cancellation, so a stuck
 * parse or transformation cannot hang the page (a timer around synchronous work could not stop
 * it). Messages carry the snapshot bytes as base64 (extension messaging is JSON). The page keeps
 * the exact bytes it sent; only those bytes (or a verified copy) can ever be delivered. Budgets
 * are in protocol.ts; the page adds SLACK_MS for transport before it gives up on its own.
 */
const SLACK_MS = 5_000;
const READY_TIMEOUT_MS = 10_000;

/** Why an isolated job produced nothing. Never carries file names or contents. */
export type IsolationFailure = Extract<
  CopyLimit,
  | 'context_invalidated'
  | 'init'
  | 'messaging'
  | 'processing'
  | 'unverified'
  | 'timeout'
  | 'cancelled'
>;

/** False once the extension was reloaded or updated under this (now orphaned) content script. */
export function extensionAlive(): boolean {
  try {
    return !!browser.runtime?.id;
  } catch {
    return false;
  }
}
/** Maps a thrown messaging error to a code; only the code is kept, never the message. */
export const failureOf = (e: unknown, fallback: 'init' | 'messaging'): IsolationFailure =>
  !extensionAlive() || /context invalidated/i.test(String((e as Error | undefined)?.message ?? e))
    ? 'context_invalidated'
    : fallback;
/** Only start-up and transport failures are retried, once; a timeout or a verdict never is. */
export const retryable = (limit: CopyLimit) => limit === 'init' || limit === 'messaging';

const never = new Promise<never>(() => undefined);
const after = <T>(ms: number, value: T) => new Promise<T>((done) => setTimeout(done, ms, value));

type Send = (message: unknown) => Promise<unknown>;
/** One isolated job with one retry for init/messaging failures. Exported for tests. */
export async function runJob(
  request: Omit<CopyRequest, 'id'>,
  budgetMs: number,
  signal?: AbortSignal,
  send: Send = (m) => browser.runtime.sendMessage(m),
): Promise<CopyResponse> {
  let r: CopyResponse = { ok: false, limit: 'init' };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) return { ok: false, limit: 'cancelled' };
    if (!extensionAlive()) return { ok: false, limit: 'context_invalidated' };
    r = await once(request, budgetMs, signal, send);
    if (r.ok || !retryable(r.limit)) return r;
  }
  return r;
}

async function once(
  request: Omit<CopyRequest, 'id'>,
  budgetMs: number,
  signal: AbortSignal | undefined,
  send: Send,
): Promise<CopyResponse> {
  const id = crypto.randomUUID();
  const fail = (limit: CopyLimit): CopyResponse => ({ ok: false, limit });
  const aborted = signal
    ? new Promise<CopyResponse>((done) => {
        if (signal.aborted) done(fail('cancelled'));
        signal.addEventListener('abort', () => done(fail('cancelled')), { once: true });
      })
    : never;
  let ready: unknown;
  try {
    ready = await Promise.race([
      send({ type: 'boundry-copy-ready' }),
      aborted,
      after(READY_TIMEOUT_MS, false),
    ]);
  } catch (e) {
    return fail(failureOf(e, 'init'));
  }
  if ((ready as CopyResponse | undefined)?.ok === false) return ready as CopyResponse; // cancelled
  if (ready !== true) return fail(extensionAlive() ? 'init' : 'context_invalidated');
  const job = send({ ...request, id }).then(
    (r): CopyResponse =>
      r && typeof r === 'object' && typeof (r as { ok?: unknown }).ok === 'boolean'
        ? (r as CopyResponse)
        : fail('messaging'), // no listener answered, or an unexpected reply
    (e: unknown) => fail(failureOf(e, 'messaging')), // e.g. the document closed mid-job
  );
  const r = await Promise.race([job, aborted, after(budgetMs + SLACK_MS, fail('timeout'))]);
  // Abandoned jobs are stopped in the offscreen document: their worker is terminated.
  if (!r.ok && (r.limit === 'cancelled' || r.limit === 'timeout') && extensionAlive())
    void send({ type: 'boundry-copy-cancel', id }).catch(() => undefined);
  return r;
}

export async function isolatedCopy(
  item: FileInspection,
  terms: readonly string[],
  signal?: AbortSignal,
): Promise<{ copy: NativeCopy } | { limit: CopyLimit }> {
  if (!extensionAlive()) return { limit: 'context_invalidated' };
  let data: string;
  try {
    data = toBase64(new Uint8Array(await item.file.arrayBuffer()));
  } catch {
    return { limit: 'unverified' };
  }
  const r = await runJob(
    { type: 'boundry-copy', name: item.name, mime: item.file.type, data, terms: [...terms] },
    COPY_TIMEOUT_MS,
    signal,
  );
  if (!r.ok) return { limit: r.limit };
  if (!('data' in r) || typeof r.data !== 'string') return { limit: 'messaging' };
  return {
    copy: {
      file: new File([fromBase64(r.data)], r.name, { type: r.mime }),
      format: r.format,
      fidelity: r.fidelity,
      changes: r.changes,
    },
  };
}

const STATUSES: FileStatus[] = ['clean', 'warning', 'blocked', 'unscannable', 'error'];
const wellFormed = (x: Inspected | undefined): x is Inspected =>
  !!x &&
  STATUSES.includes(x.status) &&
  typeof x.scanComplete === 'boolean' &&
  typeof x.format === 'string' &&
  Array.isArray(x.findings) &&
  (x.text === undefined || typeof x.text === 'string');

/**
 * The initial inspection of one selected file, in the isolated worker. The decision is the same
 * as inspectFile's; the page keeps the snapshot it sent as the only deliverable bytes.
 *
 * When the isolated sanitizer cannot be started at all (context_invalidated, init) the file is
 * inspected here instead: the identical decision, but with only soft time bounds, and a run past
 * the budget is still unscannable. Once a job was handed over, a lost reply (messaging, retried
 * once in the worker), a timeout, a crash or a cancellation is never re-run on the page: that
 * input may be what stopped the worker, and could hang the page. The file stays withheld.
 */
export async function isolatedInspect(
  original: File,
  terms: readonly string[],
  signal?: AbortSignal,
): Promise<FileInspection> {
  const base = { name: original.name, format: 'unknown', findings: [], scanComplete: false };
  if (original.size > LIMITS.maxFileBytes)
    return { ...base, file: original, status: 'unscannable', reason: 'too_large' };
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await original.arrayBuffer());
  } catch {
    return { ...base, file: original, status: 'error', reason: 'error' };
  }
  // Deliver exactly these bytes later, never a fresh read of the user's file.
  const file = new File([bytes], original.name, {
    type: original.type,
    lastModified: original.lastModified,
  });
  const r = extensionAlive()
    ? await runJob(
        {
          type: 'boundry-inspect',
          name: original.name,
          mime: original.type,
          data: toBase64(bytes),
          terms: [...terms],
        },
        INSPECT_TIMEOUT_MS,
        signal,
      )
    : ({ ok: false, limit: 'context_invalidated' } as const);
  if (r.ok) {
    const inspection = 'inspection' in r ? r.inspection : undefined;
    if (wellFormed(inspection)) return { ...inspection, name: original.name, file };
    return { ...base, file, status: 'unscannable', reason: 'error' };
  }
  if (r.limit === 'init' || r.limit === 'context_invalidated') return inspectFile(file, terms);
  return {
    ...base,
    file,
    status: 'unscannable',
    reason: r.limit === 'timeout' ? 'timeout' : 'error',
  };
}
