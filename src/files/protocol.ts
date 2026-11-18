// Messages between the page (isolate.ts), the background and the offscreen document. Kept free of
// the inspection engine so the background and offscreen bundles stay small.
import type { CopyChange, CopyFormat, CopyLimit, Fidelity } from './copy';
import { LIMITS } from './limits';
import type { FileInspection } from './types';

/**
 * Budgets (hard: the worker is terminated, measured from the offscreen document's receipt, so
 * time spent waiting for a free worker counts):
 * - inspection: read → identify → extract → scan → classify, LIMITS.timeoutMs (30 s) per file;
 * - copy: build + structural/value check + complete re-inspection, COPY_TIMEOUT_MS (60 s).
 */
export const COPY_TIMEOUT_MS = 60_000;
export const INSPECT_TIMEOUT_MS = LIMITS.timeoutMs;
/** Bumped when the messages below change: an offscreen document of another build is not used. */
export const PROTOCOL = 2;

export type CopyRequest = {
  type: 'boundry-copy' | 'boundry-inspect';
  id: string;
  name: string;
  mime: string;
  data: string;
  terms: string[];
  /** A shorter deadline (tests); never longer than the kind's budget. */
  timeoutMs?: number;
};
export type Inspected = Omit<FileInspection, 'file'>;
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
  | { ok: true; inspection: Inspected }
  | { ok: false; limit: CopyLimit };

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
