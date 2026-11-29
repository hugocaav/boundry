import { redact } from '../core/redactor';
import { assessDemo } from '../profile';
import {
  CopyError,
  FORMATS,
  maxOutputBytes,
  type Built,
  type CopyFormat,
  type CopyLimit,
  type NativeCopy,
} from './copy';
import { inspectFile } from './inspect';
import { sanitizeImage } from './image-redact';
import { sanitizeOffice, type OfficeFormat } from './office';
import { sanitizePdf } from './pdf-copy';
import { sanitizeText, type TextFormat } from './structured';
import type { FileInspection, FileReason } from './types';

const OFFICE = new Set(['docx', 'xlsx', 'pptx']);
const TEXT = new Set(['csv', 'json', 'jsonl', 'text']);
export const hasNativeCopy = (format: string): format is CopyFormat =>
  OFFICE.has(format) || TEXT.has(format) || format === 'pdf' || format === 'image';

/** A name with its findings replaced; the extension is kept unless a finding reaches into it. */
export function safeName(
  name: string,
  terms: readonly string[],
): { stem: string; ext: string } | null {
  const named = assessDemo(name, terms);
  if (named.reason) return null;
  const dot = name.lastIndexOf('.');
  const keep =
    dot > 0 &&
    /^\.[A-Za-z0-9]{1,8}$/.test(name.slice(dot)) &&
    !named.findings.some((f) => f.end > dot);
  return keep
    ? { stem: redact(name.slice(0, dot), named.findings), ext: name.slice(dot) }
    : { stem: redact(name, named.findings), ext: '' };
}

const REASON_LIMIT: Partial<Record<FileReason, CopyLimit>> = {
  images: 'images',
  embedded: 'embedded',
  macros: 'macros',
  encrypted: 'encrypted',
  unreadable: 'fonts',
};

async function build(
  item: FileInspection,
  bytes: Uint8Array,
  terms: readonly string[],
  known: string[],
): Promise<Built> {
  const format = item.format as CopyFormat;
  if (OFFICE.has(format)) return sanitizeOffice(bytes, format as OfficeFormat, terms, known);
  if (TEXT.has(format))
    return sanitizeText(bytes, format as TextFormat, item.name, item.file.type, terms, known);
  if (format === 'image') return sanitizeImage(bytes, item.file.type || 'image/png', terms, known);
  return sanitizePdf(bytes, terms, known);
}

/**
 * A verified same-format copy of an inspected file, or why there is none. The original is never
 * modified; the copy is built from the exact inspected bytes and returned only after its exact
 * bytes, under the delivered name and type, re-inspect completely with zero findings and the
 * transformer's independent check found none of the replaced values.
 */
export async function nativeCopy(
  item: FileInspection,
  terms: readonly string[],
): Promise<{ copy: NativeCopy } | { limit: CopyLimit }> {
  const format = item.format;
  if (!hasNativeCopy(format) || item.text === undefined || item.status === 'error')
    return { limit: 'unsupported' };
  // Office packages decide part by part what can be dropped (thumbnails, pictures…); for other
  // formats an incomplete inspection means no copy.
  if (
    !item.scanComplete &&
    !OFFICE.has(format) &&
    !(format === 'pdf' && item.reason === 'revisions')
  )
    return { limit: REASON_LIMIT[item.reason!] ?? 'unsupported' };
  const safe = safeName(item.name, terms);
  if (!safe) return { limit: 'unverified' };
  const info = FORMATS[format];
  const contentFindings = item.findings.some((f) => f.origin !== 'name');
  // Text files whose only finding is the name keep their bytes under a safe name.
  const renameOnly = TEXT.has(format) && item.scanComplete && !contentFindings;
  const ext = TEXT.has(format) ? safe.ext || info.ext : info.ext;
  const name = renameOnly ? `${safe.stem}${ext}` : `${safe.stem}.boundry-redacted${ext}`;
  if (assessDemo(name, terms).findings.length) return { limit: 'unverified' };
  const known = item.findings
    .filter((f) => f.origin === 'text')
    .map((f) => item.text!.slice(f.start, f.end));
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await item.file.arrayBuffer()); // the snapshot that was inspected
  } catch {
    return { limit: 'unverified' };
  }
  let built: Built;
  try {
    built = await build(item, bytes, terms, known);
  } catch (e) {
    if (e instanceof CopyError) return { limit: e.limit };
    return { limit: 'unverified' };
  }
  if (built.bytes.length > maxOutputBytes(bytes.length)) return { limit: 'too_large' };
  const type = TEXT.has(format) && item.file.type ? item.file.type : info.mime;
  const again = await inspectFile(
    new File([built.bytes as Uint8Array<ArrayBuffer>], name, { type }),
    terms,
  );
  if (
    again.format !== format ||
    again.status !== 'clean' ||
    !again.scanComplete ||
    again.findings.length
  )
    return { limit: 'unverified' };
  return {
    copy: { file: again.file, format, fidelity: info.fidelity, changes: built.changes },
  };
}

/** Word copy (kept for callers and tests that predate the shared contract). */
export async function wordCopy(
  item: FileInspection,
  terms: readonly string[],
): Promise<{ file: File } | { limit: CopyLimit }> {
  if (item.format !== 'docx') return { limit: 'unsupported' };
  const r = await nativeCopy(item, terms);
  return 'copy' in r ? { file: r.copy.file } : r;
}
