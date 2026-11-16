import { browser } from 'wxt/browser';
import {
  COPY_TIMEOUT_MS,
  fromBase64,
  toBase64,
  type CopyRequest,
  type CopyResponse,
} from '../../src/files/isolate';

// Hosts one dedicated Worker per copy job. A job that runs past the timeout, or is cancelled
// because its attempt was abandoned, is terminated: the worker's thread stops wherever it is.
const jobs = new Map<string, { worker: Worker; done: (r: CopyResponse) => void }>();
const finish = (id: string, r: CopyResponse) => {
  const job = jobs.get(id);
  if (!job) return;
  jobs.delete(id);
  job.worker.terminate();
  job.done(r);
};

browser.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id !== browser.runtime.id || !message || typeof message !== 'object') return undefined;
  const m = message as { type?: string; id?: string };
  if (m.type === 'boundry-copy-cancel' && typeof m.id === 'string') {
    finish(m.id, { ok: false, limit: 'timeout' });
    return undefined;
  }
  if (m.type !== 'boundry-copy') return undefined;
  const request = message as CopyRequest;
  return new Promise<CopyResponse>((done) => {
    const worker = new Worker(browser.runtime.getURL('/sanitizer.js'));
    jobs.set(request.id, { worker, done });
    const limit = Math.min(
      COPY_TIMEOUT_MS,
      Math.max(1, Number(request.timeoutMs) || COPY_TIMEOUT_MS),
    );
    const timer = setTimeout(() => finish(request.id, { ok: false, limit: 'timeout' }), limit);
    worker.onmessage = ({ data }) => {
      if (!data?.boundry) return; // e.g. pdf.js's own worker handshake
      clearTimeout(timer);
      finish(
        request.id,
        data.ok
          ? {
              ...data,
              boundry: undefined,
              bytes: undefined,
              data: toBase64(new Uint8Array(data.bytes)),
            }
          : { ok: false, limit: data.limit },
      );
    };
    worker.onerror = () => {
      clearTimeout(timer);
      finish(request.id, { ok: false, limit: 'isolation' });
    };
    const bytes = fromBase64(request.data);
    worker.postMessage(
      { bytes: bytes.buffer, name: request.name, mime: request.mime, terms: request.terms },
      [bytes.buffer],
    );
  });
});
