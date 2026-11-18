import { browser } from 'wxt/browser';
import {
  COPY_TIMEOUT_MS,
  INSPECT_TIMEOUT_MS,
  PROTOCOL,
  fromBase64,
  toBase64,
  type CopyRequest,
  type CopyResponse,
} from '../../src/files/protocol';

// Hosts one dedicated Worker per job, at most MAX_RUNNING at a time (others wait in order). A job
// that runs past its budget (counted from receipt, so waiting counts too), or is cancelled because
// its attempt was abandoned, is terminated: the worker's thread stops wherever it is.
const MAX_RUNNING = 2;
type Job = {
  request: CopyRequest;
  done: (r: CopyResponse) => void;
  timer: ReturnType<typeof setTimeout>;
  worker?: Worker;
};
const jobs = new Map<string, Job>();
const running = () => [...jobs.values()].filter((j) => j.worker).length;
const finish = (id: string, r: CopyResponse) => {
  const job = jobs.get(id);
  if (!job) return;
  jobs.delete(id);
  clearTimeout(job.timer);
  job.worker?.terminate();
  job.done(r);
  pump();
};
function pump() {
  for (const [id, job] of jobs) {
    if (running() >= MAX_RUNNING) return;
    if (!job.worker) start(id, job);
  }
}
function start(id: string, job: Job) {
  const { request } = job;
  const worker = new Worker(browser.runtime.getURL('/sanitizer.js'));
  job.worker = worker;
  worker.onmessage = ({ data }) => {
    if (!data?.boundry) return; // e.g. pdf.js's own worker handshake
    if (!data.ok) return finish(id, { ok: false, limit: data.limit });
    if (data.inspection) return finish(id, { ok: true, inspection: data.inspection });
    finish(id, {
      ok: true,
      data: toBase64(new Uint8Array(data.bytes)),
      name: data.name,
      mime: data.mime,
      format: data.format,
      fidelity: data.fidelity,
      changes: data.changes,
    });
  };
  worker.onerror = worker.onmessageerror = () => finish(id, { ok: false, limit: 'processing' });
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(request.data);
  } catch {
    return finish(id, { ok: false, limit: 'messaging' });
  }
  worker.postMessage(
    {
      kind: request.type,
      bytes: bytes.buffer,
      name: request.name,
      mime: request.mime,
      terms: request.terms,
    },
    [bytes.buffer],
  );
}

browser.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id !== browser.runtime.id || !message || typeof message !== 'object') return undefined;
  const m = message as { type?: string; id?: string };
  // The background's handshake: this document is live and of the same build.
  if (m.type === 'boundry-offscreen-ping')
    return Promise.resolve({ protocol: PROTOCOL, jobs: jobs.size, running: running() });
  if (m.type === 'boundry-copy-cancel' && typeof m.id === 'string') {
    finish(m.id, { ok: false, limit: 'cancelled' });
    return undefined;
  }
  if (m.type !== 'boundry-copy' && m.type !== 'boundry-inspect') return undefined;
  const request = message as CopyRequest;
  if (typeof request.id !== 'string' || jobs.has(request.id) || typeof request.data !== 'string')
    return Promise.resolve({ ok: false, limit: 'messaging' });
  const budget = m.type === 'boundry-copy' ? COPY_TIMEOUT_MS : INSPECT_TIMEOUT_MS;
  const limit = Math.min(budget, Math.max(1, Number(request.timeoutMs) || budget));
  return new Promise<CopyResponse>((done) => {
    const timer = setTimeout(() => finish(request.id, { ok: false, limit: 'timeout' }), limit);
    jobs.set(request.id, { request, done, timer });
    pump();
  });
});
