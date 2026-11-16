import { browser } from 'wxt/browser';
import type { CopyFormat, CopyLimit, CopyChange, Fidelity, NativeCopy } from './copy';
import type { FileInspection } from './types';

/**
 * Copies are built and verified in a dedicated Worker inside the extension's offscreen document,
 * never on the AI site's page: the worker is terminated on timeout or cancellation, so a stuck
 * transformation cannot hang the page (a timer around synchronous work could not stop it).
 * Messages carry the inspected bytes as base64 (extension messaging is JSON).
 */
export const COPY_TIMEOUT_MS = 60_000;

export type CopyRequest = {
  type: 'boundry-copy';
  id: string;
  name: string;
  mime: string;
  data: string;
  terms: string[];
  /** A shorter deadline (tests); never longer than COPY_TIMEOUT_MS. */
  timeoutMs?: number;
};
export type CopyResponse =
  | {
      ok: true;
      data: string;
      name: string;
      mime: string;
      format: CopyFormat;
      fidelity: Fidelity;
      changes: CopyChange[];
    }
  | { ok: false; limit: CopyLimit };

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function isolatedCopy(
  item: FileInspection,
  terms: readonly string[],
  signal?: AbortSignal,
): Promise<{ copy: NativeCopy } | { limit: CopyLimit }> {
  const id = crypto.randomUUID();
  const cancel = () =>
    void browser.runtime.sendMessage({ type: 'boundry-copy-cancel', id }).catch(() => undefined);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const ready = await browser.runtime.sendMessage({ type: 'boundry-copy-ready' });
    if (ready !== true || signal?.aborted) return { limit: 'isolation' };
    const bytes = new Uint8Array(await item.file.arrayBuffer());
    const request: CopyRequest = {
      type: 'boundry-copy',
      id,
      name: item.name,
      mime: item.file.type,
      data: toBase64(bytes),
      terms: [...terms],
    };
    const r = (await browser.runtime.sendMessage(request)) as CopyResponse | undefined;
    if (!r || typeof r !== 'object') return { limit: 'isolation' };
    if (!r.ok) return { limit: r.limit };
    return {
      copy: {
        file: new File([fromBase64(r.data)], r.name, { type: r.mime }),
        format: r.format,
        fidelity: r.fidelity,
        changes: r.changes,
      },
    };
  } catch {
    return { limit: 'isolation' };
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
