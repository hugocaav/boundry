import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { expired, LIMITS, type Budget } from './limits';
import { xmlEverything } from './ooxml';
import type { Extraction } from './types';

// With the handler on globalThis, pdf.js parses in-process ("fake worker"): no worker file to load,
// no network fetch, and no dependence on the AI site's Content-Security-Policy.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfWorker;

// Anything painted as an image may carry text we cannot read (scans, screenshots, image masks).
const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintInlineImageXObject,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageMaskXObject,
  OPS.paintImageMaskXObjectGroup,
  OPS.paintImageMaskXObjectRepeat,
  OPS.paintSolidColorImageMask,
]);
type Bag = { out: string[]; truncated: boolean };
/**
 * Every string inside a value (arrays, maps, nested objects; pdf.js {str} wrappers). Hitting the
 * depth or count cap sets `truncated`, which makes the inspection partial (never silently complete).
 */
export function collect(value: unknown, bag: Bag, depth = 0): Bag {
  if (value === null || value === undefined || typeof value !== 'object') {
    if (typeof value === 'string' && value.trim()) {
      if (bag.out.length >= 50_000) bag.truncated = true;
      else bag.out.push(value);
    }
    return bag;
  }
  if (depth > 8) {
    bag.truncated = true;
    return bag;
  }
  if (Array.isArray(value)) for (const v of value) collect(v, bag, depth + 1);
  else if (value instanceof Map) for (const v of value.values()) collect(v, bag, depth + 1);
  else if ('str' in value) collect((value as { str: unknown }).str, bag, depth + 1);
  else for (const v of Object.values(value)) collect(v, bag, depth + 1);
  return bag;
}
const count = (raw: string, token: string) => {
  let n = 0;
  for (let i = raw.indexOf(token); i >= 0; i = raw.indexOf(token, i + token.length)) n++;
  return n;
};
/**
 * Earlier revisions (incremental updates) keep replaced text in the file. Every save writes a
 * startxref/%%EOF and an update's trailer points back with /Prev. A linearized file legitimately has
 * two sections, but only while its /L still equals the file length: appending an update changes the
 * length, so the exception cannot be reused. Any doubt counts as revised.
 */
function revisedIn(raw: string, length: number): boolean {
  const saves = Math.max(count(raw, 'startxref'), count(raw, '%%EOF'));
  const linearization =
    /^%PDF-[\d.]+\s[\s\S]{0,200}?\d+\s+\d+\s+obj\s*<<([^>]*\/Linearized[^>]*)>>/.exec(
      raw.slice(0, 1024),
    );
  const declared = linearization && /\/L\s+(\d+)/.exec(linearization[1]!);
  if (declared && Number(declared[1]) === length) return saves > 2;
  return saves > 1 || /\/Prev\s+\d/.test(raw);
}
export const hasRevisions = (bytes: Uint8Array) =>
  revisedIn(new TextDecoder('latin1').decode(bytes), bytes.length);
/** Fonts without Unicode mappings extract as U+FFFD or private-use glyphs: values could hide there. */
export const isGarbled = (text: string) =>
  text.includes(String.fromCharCode(0xfffd)) || /\p{Co}/u.test(text);

export async function extractPdf(bytes: Uint8Array, budget: Budget): Promise<Extraction> {
  const raw = new TextDecoder('latin1').decode(bytes);
  const revised = revisedIn(raw, bytes.length);
  // Any metadata/outline/field/script call that fails, or a capped collection, makes the result
  // partial: a parsing error must never leave the file looking completely inspected.
  let partial = false;
  const safely = async <T>(work: Promise<T>): Promise<T | null> => {
    try {
      return await work;
    } catch {
      partial = true;
      return null;
    }
  };
  const strings = (value: unknown, out: string[] = []) => {
    if (collect(value, { out, truncated: false }).truncated) partial = true;
    return out;
  };
  const task = getDocument({
    data: bytes.slice(), // pdf.js takes ownership of the buffer
    disableFontFace: true,
    useSystemFonts: false,
    disableAutoFetch: true,
    disableStream: true,
    stopAtErrors: true,
    enableXfa: false,
    isOffscreenCanvasSupported: false,
    verbosity: 0,
  });
  // A timeout or cancellation destroys the parsing task: in-flight page work is rejected.
  budget.abort = () => void task.destroy();
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    return {
      reason:
        (error as { name?: string })?.name === 'PasswordException' ? 'encrypted' : 'malformed',
    };
  }
  try {
    if (doc.numPages > LIMITS.maxPdfPages) return { reason: 'too_large' };
    let images = false;
    let embedded = Boolean(doc.isPureXfa);
    const attachments = await doc.getAttachments();
    // pdf.js 6 returns a Map (Object.keys of a Map is always empty).
    const count =
      attachments instanceof Map ? attachments.size : Object.keys(attachments ?? {}).length;
    if (count) embedded = true;
    const pages: string[] = [];
    let readable = false;
    for (let n = 1; n <= doc.numPages; n++) {
      if (expired(budget)) return { reason: 'timeout' };
      const page = await doc.getPage(n);
      let text = '';
      for (const item of (await page.getTextContent()).items)
        if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
      if ((await page.getOperatorList()).fnArray.some((op) => IMAGE_OPS.has(op))) images = true;
      const notes: string[] = [];
      for (const a of (await page.getAnnotations()) as Record<string, unknown>[]) {
        if (a.subtype === 'FileAttachment') embedded = true;
        // Field values can be arrays (list boxes, multi-select); collect every string.
        strings(
          [a.contentsObj, a.titleObj, a.richText, a.fieldValue, a.alternativeText, a.url],
          notes,
        );
      }
      budget.chars += text.length;
      if (budget.chars > LIMITS.maxExtractedChars) return { reason: 'too_large' };
      if (text.trim()) readable = true;
      pages.push(
        `## Page ${n}\n\n${text.trim()}${notes.length ? `\n\n### Annotations and form fields\n\n${notes.join('\n')}` : ''}`,
      );
      page.cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0)); // keep the chat page responsive
    }
    if (!readable) return { reason: 'no_text' };
    const meta = await safely(doc.getMetadata());
    // Every Info entry, including custom keys (not just Title/Author/…).
    const props = Object.entries((meta?.info ?? {}) as Record<string, unknown>).flatMap(([k, v]) =>
      strings(v).map((s) => `${k}: ${s}`),
    );
    const outline: string[] = [];
    const walk = (items: unknown) => {
      for (const item of (Array.isArray(items) ? items : []) as {
        title?: unknown;
        items?: unknown;
      }[]) {
        strings(item.title, outline);
        walk(item.items);
      }
    };
    walk(await safely(doc.getOutline()));
    // Scanned but not copied into a sanitized file: XMP packet, all form fields, scripts.
    const fields = await safely(doc.getFieldObjects());
    const scripts = await safely(doc.getJSActions());
    // pdf.js returns "" (not null) for metadata it cannot parse, so an empty result is unreadable.
    const raw0 = meta?.metadata?.getRaw();
    const xmp = typeof raw0 === 'string' && raw0.trim() ? raw0 : undefined;
    // Uncompressed metadata streams and XMP packets are scanned straight from the bytes, whatever
    // pdf.js made of them; a metadata stream we could not read at all makes the result partial.
    const plain = [
      ...raw.matchAll(/<<([^>]*\/Type\s*\/Metadata[^>]*)>>\s*stream\r?\n([\s\S]*?)endstream/g),
    ]
      .filter((m) => !/\/Filter/.test(m[1]!))
      .map((m) => m[2]!);
    const packets = [...raw.matchAll(/<x:xmpmeta[\s\S]*?(?:<\/x:xmpmeta>|endstream)/g)].map(
      (m) => m[0],
    );
    if (/\/Metadata\b/.test(raw) && !xmp && !plain.length && !packets.length) partial = true;
    const extra = [
      xmp ? xmlEverything(xmp) : '',
      ...plain.map(xmlEverything),
      ...packets.map(xmlEverything),
      ...strings(fields),
      ...strings(scripts),
      // Document properties are scanned, but they are not document text: never in a text copy.
      ...props,
    ].join('\n');
    // JavaScript can assemble or hide content; earlier revisions (incremental updates) keep
    // replaced text in the file. Neither is inspected, so the original is never delivered.
    const active =
      Boolean(scripts && Object.keys(scripts).length) || Boolean(await safely(doc.hasJSActions()));
    const text = [pages.join('\n\n'), outline.length ? `## Outline\n\n${outline.join('\n')}` : '']
      .filter(Boolean)
      .join('\n\n');
    const garbled = isGarbled(text);
    return {
      format: 'pdf',
      text,
      extra,
      complete: !images && !embedded && !garbled && !active && !revised && !partial,
      reason:
        embedded || active || partial
          ? 'embedded'
          : revised
            ? 'revisions'
            : images
              ? 'images'
              : garbled
                ? 'unreadable'
                : undefined,
    };
  } finally {
    await task.destroy();
  }
}
