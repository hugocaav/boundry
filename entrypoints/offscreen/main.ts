import { browser } from 'wxt/browser';
import { identify } from '../../src/files/identify';
import {
  COPY_TIMEOUT_MS,
  fromBase64,
  INSPECT_TIMEOUT_MS,
  PROTOCOL,
  toBase64,
  type CopyRequest,
  type CopyResponse,
} from '../../src/files/protocol';

// Hosts one dedicated Worker per job, at most MAX_RUNNING at a time (others wait in order). A job
// that runs past its budget (counted from receipt, so waiting counts too), or is cancelled because
// its attempt was abandoned, is terminated: the worker's thread stops wherever it is.
// Images run offline Tesseract WASM OCR via its own dedicated /ocr/worker.min.js worker hosted here.
const MAX_RUNNING = 2;
type Job = {
  request: CopyRequest;
  done: (r: CopyResponse) => void;
  timer: ReturnType<typeof setTimeout>;
  worker?: Worker;
  isImage?: boolean;
  active?: boolean;
};
const jobs = new Map<string, Job>();
const running = () => [...jobs.values()].filter((j) => j.active).length;
const finish = (id: string, r: CopyResponse) => {
  const job = jobs.get(id);
  if (!job) return;
  jobs.delete(id);
  clearTimeout(job.timer);
  job.worker?.terminate();
  if (job.isImage && !r.ok && (r.limit === 'timeout' || r.limit === 'cancelled')) {
    void import('../../src/files/image-redact').then((m) => m.terminateOcrWorker());
  }
  job.done(r);
  pump();
};
function pump() {
  for (const [id, job] of jobs) {
    if (running() >= MAX_RUNNING) return;
    if (!job.active) start(id, job);
  }
}

async function runImageJob(id: string, request: CopyRequest) {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64(request.data);
  } catch {
    return finish(id, { ok: false, limit: 'messaging' });
  }
  try {
    const { inspectFile, nativeCopy } = await import('../../src/files/inspect');
    const file = new File([bytes], request.name, { type: request.mime || 'image/png' });
    const item = await inspectFile(file, request.terms);
    if (!jobs.has(id)) return;
    if (request.type === 'boundry-inspect') {
      const { file: _omit, ...inspection } = item;
      void _omit;
      return finish(id, { ok: true, inspection });
    }
    const r = await nativeCopy(item, request.terms);
    if (!jobs.has(id)) return;
    if ('limit' in r) return finish(id, { ok: false, limit: r.limit });
    finish(id, {
      ok: true,
      data: toBase64(new Uint8Array(await r.copy.file.arrayBuffer())),
      name: r.copy.file.name,
      mime: r.copy.file.type,
      format: r.copy.format,
      fidelity: r.copy.fidelity,
      changes: r.copy.changes,
    });
  } catch {
    finish(id, { ok: false, limit: 'processing' });
  }
}

function isImageRequest(request: CopyRequest): boolean {
  try {
    // Only decode the first 32 base64 chars (~24 bytes) to identify image magic headers cheaply.
    const head = fromBase64(request.data.slice(0, 32));
    return identify(head) === 'image';
  } catch {
    return false;
  }
}

function start(id: string, job: Job) {
  const { request } = job;
  job.active = true;
  if (isImageRequest(request)) {
    job.isImage = true;
    void runImageJob(id, request);
    return;
  }
  const worker = new Worker(browser.runtime.getURL('/sanitizer.js'));
  job.worker = worker;
  worker.onmessage = ({ data }) => {
    if (!data?.boundry) return; // e.g. pdf.js's own worker handshake
    if (!data.ok) return finish(id, { ok: false, limit: data.limit });
    if (data.inspection) return finish(id, { ok: true, inspection: data.inspection });
    finish(id, {
      ok: true,
      data: data.data,
      name: data.name,
      mime: data.mime,
      format: data.format,
      fidelity: data.fidelity,
      changes: data.changes,
    });
  };
  worker.onerror = worker.onmessageerror = () => finish(id, { ok: false, limit: 'processing' });
  // Base64 is decoded and encoded inside the worker: this thread only relays strings, so it keeps
  // answering the background's ping even while large files are in flight.
  worker.postMessage({
    kind: request.type,
    data: request.data,
    name: request.name,
    mime: request.mime,
    terms: request.terms,
  });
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
