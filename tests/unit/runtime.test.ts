// Isolated-runtime error mapping, retry and fallback decisions (isolate.ts). Synthetic data only.
import { afterEach, describe, expect, it, vi } from 'vitest';

type Msg = { type: string; id?: string };
type Send = (m: unknown) => Promise<unknown>;
const fake = {
  runtime: {
    id: 'test' as string | undefined,
    sendMessage: (() => Promise.resolve(undefined)) as Send,
  },
};
vi.mock('wxt/browser', () => ({ browser: fake }));

const { runJob, failureOf, retryable, isolatedInspect, isolatedCopy } =
  await import('../../src/files/isolate');
const { inspectFile } = await import('../../src/files/inspect');

const request = { type: 'boundry-copy' as const, name: 'a.txt', mime: '', data: '', terms: [] };
const invalidated = () => Promise.reject(new Error('Extension context invalidated.'));
const noReceiver = () =>
  Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
const portClosed = () =>
  Promise.reject(new Error('The message port closed before a response was received.'));
/** A scripted runtime: answers each message type from its own queue; records every message. */
function runtime(script: Record<string, (() => Promise<unknown>)[]>) {
  const sent: Msg[] = [];
  const send: Send = (message) => {
    const m = message as Msg;
    sent.push(m);
    const next = script[m.type]?.shift();
    return next ? next() : Promise.resolve(undefined);
  };
  fake.runtime.sendMessage = send;
  return { sent, send, jobs: () => sent.filter((m) => m.type === request.type).length };
}
const ok = (v: unknown) => () => Promise.resolve(v);
afterEach(() => {
  fake.runtime.id = 'test';
  vi.restoreAllMocks();
});

describe('error codes', () => {
  it('maps thrown messaging errors without keeping their text', () => {
    expect(failureOf(new Error('Extension context invalidated.'), 'messaging')).toBe(
      'context_invalidated',
    );
    expect(failureOf(new Error('Receiving end does not exist.'), 'init')).toBe('init');
    expect(failureOf(new Error('message port closed'), 'messaging')).toBe('messaging');
    fake.runtime.id = undefined;
    expect(failureOf(new Error('anything'), 'messaging')).toBe('context_invalidated');
  });
  it('retries only start-up and transport failures', () => {
    expect(['init', 'messaging'].every((l) => retryable(l as never))).toBe(true);
    for (const l of ['timeout', 'cancelled', 'processing', 'unverified', 'context_invalidated'])
      expect(retryable(l as never)).toBe(false);
  });
});

describe('runJob', () => {
  it('retries once when the offscreen document could not start, then succeeds', async () => {
    const r = runtime({
      'boundry-copy-ready': [noReceiver, ok(true)],
      'boundry-copy': [ok({ ok: false, limit: 'unsupported' })],
    });
    expect(await runJob(request, 1000, undefined, r.send)).toEqual({
      ok: false,
      limit: 'unsupported',
    });
    expect(r.jobs()).toBe(1);
  });
  it('a port closed mid-job is retried once with a fresh id; a second loss is reported', async () => {
    const r = runtime({
      'boundry-copy-ready': [ok(true), ok(true)],
      'boundry-copy': [portClosed, portClosed],
    });
    expect(await runJob(request, 1000, undefined, r.send)).toEqual({
      ok: false,
      limit: 'messaging',
    });
    const ids = r.sent.filter((m) => m.type === 'boundry-copy').map((m) => m.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
  it('no reply (no listener answered) counts as messaging', async () => {
    const r = runtime({ 'boundry-copy-ready': [ok(true), ok(true)] });
    expect(await runJob(request, 1000, undefined, r.send)).toEqual({
      ok: false,
      limit: 'messaging',
    });
    expect(r.jobs()).toBe(2);
  });
  it('ready=false is an init failure, retried once', async () => {
    const r = runtime({ 'boundry-copy-ready': [ok(false), ok(false)] });
    expect(await runJob(request, 1000, undefined, r.send)).toEqual({ ok: false, limit: 'init' });
    expect(r.sent.filter((m) => m.type === 'boundry-copy-ready')).toHaveLength(2);
    expect(r.jobs()).toBe(0);
  });
  it('an invalidated extension context is reported at once and never retried', async () => {
    const r = runtime({ 'boundry-copy-ready': [invalidated, invalidated] });
    expect(await runJob(request, 1000, undefined, r.send)).toEqual({
      ok: false,
      limit: 'context_invalidated',
    });
    expect(r.sent).toHaveLength(1);
    fake.runtime.id = undefined; // orphaned content script: nothing is even sent
    const s = runtime({});
    expect(await runJob(request, 1000, undefined, s.send)).toEqual({
      ok: false,
      limit: 'context_invalidated',
    });
    expect(s.sent).toHaveLength(0);
  });
  it.each(['timeout', 'processing', 'unverified', 'too_large'])(
    'a %s verdict from the sanitizer is final',
    async (limit) => {
      const r = runtime({
        'boundry-copy-ready': [ok(true), ok(true)],
        'boundry-copy': [ok({ ok: false, limit }), ok({ ok: true })],
      });
      expect(await runJob(request, 1000, undefined, r.send)).toEqual({ ok: false, limit });
      expect(r.jobs()).toBe(1);
    },
  );
  it('cancellation answers at once and stops the job in the offscreen document', async () => {
    const r = runtime({
      'boundry-copy-ready': [ok(true)],
      'boundry-copy': [() => new Promise(() => undefined)],
    });
    const abort = new AbortController();
    const pending = runJob(request, 60_000, abort.signal, r.send);
    await new Promise((done) => setTimeout(done, 5));
    abort.abort();
    expect(await pending).toEqual({ ok: false, limit: 'cancelled' });
    const job = r.sent.find((m) => m.type === 'boundry-copy')!;
    expect(r.sent.at(-1)).toEqual({ type: 'boundry-copy-cancel', id: job.id });
    expect(await runJob(request, 1000, abort.signal, r.send)).toEqual({
      ok: false,
      limit: 'cancelled',
    });
  });
  it('a reply that never comes is a timeout on the page too (budget plus slack)', async () => {
    vi.useFakeTimers();
    try {
      const r = runtime({
        'boundry-copy-ready': [ok(true)],
        'boundry-copy': [() => new Promise(() => undefined)],
      });
      const pending = runJob(request, 100, undefined, r.send);
      await vi.advanceTimersByTimeAsync(5_200);
      expect(await pending).toEqual({ ok: false, limit: 'timeout' });
      expect(r.sent.at(-1)?.type).toBe('boundry-copy-cancel');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('isolatedInspect', () => {
  const text = 'SSN: 123-45-6789\n';
  const file = () => new File([text], 'notes.txt', { type: 'text/plain' });
  it('uses the worker verdict but delivers only the page snapshot', async () => {
    const worker = await inspectFile(file(), []);
    const inspection = { ...worker, file: undefined };
    runtime({
      'boundry-copy-ready': [ok(true)],
      'boundry-inspect': [ok({ ok: true, inspection: { ...inspection, name: 'other' } })],
    });
    const original = file();
    const r = await isolatedInspect(original, []);
    expect(r).toMatchObject({
      name: 'notes.txt',
      status: worker.status,
      findings: worker.findings,
    });
    expect(r.file).not.toBe(original);
    expect(await r.file.text()).toBe(text);
  });
  it('when the sanitizer cannot be reached, inspects on the page with the same decision', async () => {
    const scripts: Record<string, (() => Promise<unknown>)[]>[] = [
      { 'boundry-copy-ready': [noReceiver, noReceiver] },
      { 'boundry-copy-ready': [invalidated] },
    ];
    for (const script of scripts) {
      runtime(script);
      const r = await isolatedInspect(file(), []);
      const page = await inspectFile(file(), []);
      expect({ ...r, file: undefined }).toEqual({ ...page, file: undefined });
      expect(r.status).toBe('blocked');
    }
  });
  it('a reply lost twice after the job was handed over is withheld, not re-run on the page', async () => {
    runtime({
      'boundry-copy-ready': [ok(true), ok(true)],
      'boundry-inspect': [portClosed, portClosed],
    });
    const r = await isolatedInspect(file(), []);
    expect(r.status).toBe('unscannable');
    expect(r.scanComplete).toBe(false);
  });
  it.each([
    ['timeout', 'timeout'],
    ['processing', 'error'],
    ['cancelled', 'error'],
  ])('a %s in the worker is unscannable (%s), never retried on the page', async (limit, reason) => {
    const r0 = runtime({
      'boundry-copy-ready': [ok(true)],
      'boundry-inspect': [ok({ ok: false, limit })],
    });
    const r = await isolatedInspect(file(), []);
    expect(r).toMatchObject({ status: 'unscannable', reason, scanComplete: false, findings: [] });
    expect(r0.sent.filter((m) => m.type === 'boundry-inspect')).toHaveLength(1);
  });
  it('a malformed verdict is unscannable', async () => {
    runtime({
      'boundry-copy-ready': [ok(true)],
      'boundry-inspect': [ok({ ok: true, inspection: { status: 'clean' } })],
    });
    expect(await isolatedInspect(file(), [])).toMatchObject({ status: 'unscannable' });
  });
});

describe('isolatedCopy', () => {
  it('reports context_invalidated in an orphaned content script', async () => {
    fake.runtime.id = undefined;
    const item = await inspectFile(new File(['SSN: 123-45-6789'], 'a.txt'), []);
    expect(await isolatedCopy(item, [])).toEqual({ limit: 'context_invalidated' });
  });
});

describe('inspectFile budget', () => {
  it('a run past the whole-operation budget is unscannable, never clean', async () => {
    const real = Date.now();
    let calls = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => real + 1000 * calls++);
    const r = await inspectFile(new File(['public text'], 'a.txt'), [], 2500);
    expect(r).toMatchObject({ status: 'unscannable', reason: 'timeout', scanComplete: false });
    vi.restoreAllMocks();
    expect(await inspectFile(new File(['public text'], 'a.txt'), [], 2500)).toMatchObject({
      status: 'clean',
      scanComplete: true,
    });
  });
});
