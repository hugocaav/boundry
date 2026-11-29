import { assessDemo, assessFile, decide } from '../profile';
import { redact } from '../core/redactor';
import type { SensitiveFinding } from '../core/types';
import { decodeText, identify } from './identify';
import { detectCsv, isJson, isJsonl } from './structured';
import { LIMITS, newBudget, type Budget } from './limits';
import { extractImageMetadata, ocrImage } from './image-redact';
import { extractOoxml } from './ooxml';
import { extractPdf } from './pdf';
import type { Extraction, FileFinding, FileInspection } from './types';

export { nativeCopy, wordCopy } from './native';

// PDF extraction breaks lines inside values ("123-45-\n6789"); scan a rejoined variant as well.
const rejoined = (text: string) =>
  text.replace(/([-/._@:])\n/g, '$1').replace(/\n(?=[-/._@])/g, '');
const utf16 = (s: string) => new Uint8Array([...s].flatMap((c) => [c.charCodeAt(0), 0]));
const contains = (hay: Uint8Array, needle: Uint8Array) => {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
};

async function extract(bytes: Uint8Array, budget: Budget): Promise<Extraction> {
  switch (identify(bytes)) {
    case 'empty':
      return { format: 'text', text: '', complete: true };
    case 'text':
      return { format: 'text', text: decodeText(bytes)!, complete: true };
    case 'pdf':
      return extractPdf(bytes, budget);
    case 'zip':
      return extractOoxml(bytes, budget);
    case 'cfb': // Office encryption wraps OOXML in a CFB container with an "EncryptedPackage" stream
      return {
        format: 'office',
        reason: contains(bytes, utf16('EncryptedPackage')) ? 'encrypted' : 'legacy_office',
      };
    case 'image': {
      const meta = extractImageMetadata(bytes);
      const ocr = await ocrImage(bytes, 'image/png', budget);
      if (ocr) {
        return {
          format: 'image',
          text: ocr.text,
          ...(meta ? { extra: meta } : {}),
          complete: true,
        };
      }
      return { format: 'image', reason: 'image', ...(meta ? { extra: meta } : {}) };
    }
    case 'rtf':
      return { format: 'rtf', reason: 'rtf' };
    default:
      return { format: 'binary', reason: 'unsupported_type' };
  }
}

/**
 * Run the extraction under the budget. On timeout the budget is cancelled and its abort hook runs
 * (pdf.js parsing is destroyed; OOXML stops before the next part). A late result is discarded.
 * ponytail: one synchronous step (inflating a single zip entry, one pdf.js call) cannot be
 * interrupted from the same thread. The hard bound is the isolated worker (isolate.ts), which is
 * terminated at the budget; on the page this timer and inspectFile's deadline are soft bounds.
 */
async function bounded(bytes: Uint8Array, timeoutMs: number): Promise<Extraction> {
  const budget = newBudget(timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      extract(bytes, budget).catch((): Extraction => ({ reason: 'error' })),
      new Promise<Extraction>((done) => {
        timer = setTimeout(() => {
          budget.cancelled = true;
          budget.abort?.();
          done({ reason: 'timeout' });
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    budget.cancelled = true; // nothing started by this inspection keeps running after it settles
  }
}

export async function inspectFile(
  original: File,
  terms: readonly string[],
  timeoutMs: number = LIMITS.timeoutMs,
): Promise<FileInspection> {
  // One budget for the whole operation: read → identify → extract → scan → classify.
  const deadline = Date.now() + timeoutMs;
  const base = {
    name: original.name,
    file: original,
    format: 'unknown',
    findings: [],
    scanComplete: false,
  };
  if (original.size > LIMITS.maxFileBytes)
    return { ...base, status: 'unscannable', reason: 'too_large' };
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await original.arrayBuffer());
  } catch {
    return { ...base, status: 'error', reason: 'error' }; // e.g. file changed on disk after selection
  }
  // Deliver exactly these bytes later, never a fresh read of the user's file (no time-of-check gap).
  const file = new File([bytes], original.name, {
    type: original.type,
    lastModified: original.lastModified,
  });
  const ex = await bounded(bytes, Math.max(1, deadline - Date.now()));
  // Text formats are told apart by content (validated), not trusted from the name alone.
  const format =
    ex.format === 'text' && ex.text
      ? detectCsv(ex.text, original.name, original.type)
        ? 'csv'
        : isJsonl(ex.text, original.name)
          ? 'jsonl'
          : isJson(ex.text)
            ? 'json'
            : 'text'
      : (ex.format ?? base.format);
  if (ex.text === undefined) {
    // Even for fail-closed unscannable images, surface any sensitive metadata found in PNG/EXIF.
    const metaFindings: FileFinding[] = [];
    if (ex.extra) {
      const scan = assessFile(ex.extra, terms);
      if (!scan.reason) {
        for (const f of scan.findings) metaFindings.push({ ...f, origin: 'hidden' });
      }
    }
    return {
      ...base,
      file,
      format,
      status: 'unscannable',
      reason: ex.reason ?? 'error',
      findings: metaFindings,
    };
  }
  if (ex.text.length + (ex.extra?.length ?? 0) > LIMITS.maxExtractedChars)
    return { ...base, file, format, status: 'unscannable', reason: 'too_large' };
  // Every pass contributes: readable text, its line-rejoined variant, hidden content, and the
  // file name (the site receives the name too). Occurrences in the readable text are all kept;
  // other passes add only values not already seen, so one value is not counted several times.
  const passes: [FileFinding['origin'], string][] = [
    ['text', ex.text],
    ['joined', rejoined(ex.text)],
  ];
  if (ex.extra) passes.push(['hidden', ex.extra], ['joined', rejoined(ex.extra)]);
  const findings: FileFinding[] = [];
  const seen = new Set<string>();
  for (const [origin, source] of passes) {
    const scan = assessFile(source, terms);
    if (scan.reason) return { ...base, file, format, status: 'error', reason: 'error' };
    const fresh = new Set<string>();
    for (const f of scan.findings) {
      const key = `${f.type}:${source.slice(f.start, f.end).replace(/\s+/g, '')}`;
      if (origin !== 'text' && (seen.has(key) || fresh.has(key))) continue;
      fresh.add(key);
      findings.push({ ...f, origin });
    }
    for (const key of fresh) seen.add(key);
  }
  const named = assessDemo(original.name, terms);
  if (named.reason) return { ...base, file, format, status: 'error', reason: 'error' };
  for (const f of named.findings) findings.push({ ...f, origin: 'name' });
  // Scanning cannot be interrupted here, but a run past the budget never counts as inspected.
  if (Date.now() > deadline)
    return { ...base, file, format, status: 'unscannable', reason: 'timeout' };
  const decision = decide(findings);
  return {
    name: original.name,
    file,
    format,
    status: decision === 'BLOCK' ? 'blocked' : decision === 'WARN' ? 'warning' : 'clean',
    scanComplete: ex.complete === true,
    findings,
    reason: ex.reason,
    text: ex.text,
    uninspected: ex.uninspected,
  };
}

/** A name with its findings replaced; the extension is kept unless a finding reaches into it. */
function safeName(name: string, findings: SensitiveFinding[]): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.');
  const keep =
    dot > 0 && /^\.[A-Za-z0-9]{1,8}$/.test(name.slice(dot)) && !findings.some((f) => f.end > dot);
  return keep
    ? { stem: redact(name.slice(0, dot), findings), ext: name.slice(dot) }
    : { stem: redact(name, findings), ext: '' };
}

/**
 * A replacement the site may receive instead of the original. Either the same inspected bytes
 * under a safe name (when only the file name was sensitive and the whole file was inspected), or a
 * new file built only from the inspected text with every finding replaced. Returns null unless the
 * result (name and content) re-scans with zero findings and contains none of the original values.
 */
export function sanitizedCopy(item: FileInspection, terms: readonly string[]): File | null {
  if (item.text === undefined || item.status === 'error') return null;
  const scan = assessFile(item.text, terms);
  const named = assessDemo(item.name, terms);
  if (scan.reason || named.reason) return null;
  const { stem, ext } = safeName(item.name, named.findings);
  const plain = ['text', 'csv', 'json', 'jsonl'].includes(item.format);
  const renameOnly = item.scanComplete && item.findings.every((f) => f.origin === 'name');
  if (renameOnly && !named.findings.length) return null; // clean and complete: nothing to replace
  const name = renameOnly
    ? `${stem}${ext}`
    : `${stem}.boundry-redacted${plain ? (/^json/.test(item.format) ? '.txt' : ext || '.txt') : '.md'}`;
  if (assessDemo(name, terms).findings.length) return null;
  if (renameOnly) return new File([item.file], name, { type: item.file.type });
  const body = redact(item.text, scan.findings);
  const output = plain
    ? body
    : `<!-- Sanitized text version of "${stem}${ext}", created locally by Boundry. Layout, images and embedded objects were removed; sensitive values were replaced with [REDACTED_...] placeholders. -->\n\n${body}\n`;
  const verify = [assessFile(output, terms), assessFile(rejoined(output), terms)];
  if (verify.some((r) => r.reason || r.findings.length)) return null;
  for (const f of scan.findings) {
    const value = (item.text.slice(f.start, f.end) || '').trim();
    if (value.length >= 4 && output.includes(value)) return null;
  }
  return new File([output], name, { type: plain ? 'text/plain' : 'text/markdown' });
}
