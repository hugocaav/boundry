import { assessDemo, assessFile } from '../profile';
import { redact } from '../core/redactor';
import type { Decision } from '../core/types';
import { decodeText, identify } from './identify';
import { LIMITS } from './limits';
import { extractOoxml } from './ooxml';
import { extractPdf } from './pdf';
import type { Extraction, FileInspection } from './types';

const rank: Record<Decision, number> = { ALLOW: 0, WARN: 1, REDACT: 2, BLOCK: 3 };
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

async function extract(bytes: Uint8Array): Promise<Extraction> {
  switch (identify(bytes)) {
    case 'empty':
      return { format: 'text', text: '', complete: true };
    case 'text':
      return { format: 'text', text: decodeText(bytes)!, complete: true };
    case 'pdf':
      return extractPdf(bytes);
    case 'zip':
      return extractOoxml(bytes);
    case 'cfb': // Office encryption wraps OOXML in a CFB container with an "EncryptedPackage" stream
      return {
        format: 'office',
        reason: contains(bytes, utf16('EncryptedPackage')) ? 'encrypted' : 'legacy_office',
      };
    case 'image':
      return { format: 'image', reason: 'image' };
    case 'rtf':
      return { format: 'rtf', reason: 'rtf' };
    default:
      return { format: 'binary', reason: 'unsupported_type' };
  }
}

const within = <T>(work: Promise<T>, fallback: T) =>
  Promise.race([
    work,
    new Promise<T>((done) => setTimeout(() => done(fallback), LIMITS.timeoutMs)),
  ]);

export async function inspectFile(
  original: File,
  terms: readonly string[],
): Promise<FileInspection> {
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
  const ex = await within(
    extract(bytes).catch((): Extraction => ({ reason: 'error' })),
    { reason: 'timeout' },
  );
  const format = ex.format ?? base.format;
  if (ex.text === undefined)
    return { ...base, file, format, status: 'unscannable', reason: ex.reason ?? 'error' };
  if (ex.text.length + (ex.extra?.length ?? 0) > LIMITS.maxExtractedChars)
    return { ...base, file, format, status: 'unscannable', reason: 'too_large' };
  const scan = assessFile(ex.text, terms);
  const others = [assessFile(rejoined(ex.text), terms)];
  if (ex.extra) others.push(assessFile(ex.extra, terms), assessFile(rejoined(ex.extra), terms));
  if (scan.reason || others.some((r) => r.reason))
    return { ...base, file, format, status: 'error', reason: 'error' };
  // The strongest decision wins; findings shown are from the scan that produced it.
  const strongest = others.reduce((a, b) => (rank[b.decision] > rank[a.decision] ? b : a), scan);
  return {
    name: original.name,
    file,
    format,
    status:
      strongest.decision === 'BLOCK'
        ? 'blocked'
        : strongest.decision === 'WARN'
          ? 'warning'
          : 'clean',
    scanComplete: ex.complete === true,
    findings: strongest.findings,
    reason: ex.reason,
    text: ex.text,
  };
}

/**
 * A new file built only from the inspected text with every finding replaced. Returns null unless
 * the result re-scans with zero findings and contains none of the original values.
 */
export function sanitizedCopy(item: FileInspection, terms: readonly string[]): File | null {
  if (item.text === undefined || item.status === 'error') return null;
  const scan = assessFile(item.text, terms);
  if (scan.reason) return null;
  const body = redact(item.text, scan.findings);
  const nameFindings = assessDemo(item.name, terms).findings;
  const safeName = nameFindings.length ? redact(item.name, nameFindings) : item.name;
  const dot = safeName.lastIndexOf('.');
  const stem = dot > 0 ? safeName.slice(0, dot) : safeName;
  const plain = item.format === 'text';
  const output = plain
    ? body
    : `<!-- Sanitized text version of "${safeName}", created locally by Boundry. Layout, images and embedded objects were removed; sensitive values were replaced with [REDACTED_...] placeholders. -->\n\n${body}\n`;
  const verify = [assessFile(output, terms), assessFile(rejoined(output), terms)];
  if (verify.some((r) => r.reason || r.findings.length)) return null;
  for (const f of scan.findings) {
    const value = (item.text.slice(f.start, f.end) || '').trim();
    if (value.length >= 4 && output.includes(value)) return null;
  }
  return new File(
    [output],
    `${stem}.boundry-redacted${plain && dot > 0 ? safeName.slice(dot) : '.md'}`,
    {
      type: plain ? 'text/plain' : 'text/markdown',
    },
  );
}
