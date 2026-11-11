import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { LIMITS } from './limits';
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
/** Every string inside a value (arrays, maps, nested objects; pdf.js {str} wrappers), bounded. */
function strings(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || out.length > 50_000) return out;
  if (typeof value === 'string') {
    if (value.trim()) out.push(value);
  } else if (Array.isArray(value)) for (const v of value) strings(v, out, depth + 1);
  else if (value instanceof Map) for (const v of value.values()) strings(v, out, depth + 1);
  else if (value && typeof value === 'object')
    if ('str' in value) strings((value as { str: unknown }).str, out, depth + 1);
    else for (const v of Object.values(value)) strings(v, out, depth + 1);
  return out;
}
/** More %%EOF markers than a single (optionally linearized) save means earlier revisions remain. */
export function hasRevisions(bytes: Uint8Array): boolean {
  const raw = new TextDecoder('latin1').decode(bytes);
  let eofs = 0;
  for (let i = raw.indexOf('%%EOF'); i >= 0; i = raw.indexOf('%%EOF', i + 5)) eofs++;
  const linearized = raw.slice(0, 1024).includes('/Linearized');
  return eofs > (linearized ? 2 : 1);
}
/** Fonts without Unicode mappings extract as U+FFFD or private-use glyphs: values could hide there. */
export const isGarbled = (text: string) =>
  text.includes(String.fromCharCode(0xfffd)) || /\p{Co}/u.test(text);

export async function extractPdf(bytes: Uint8Array): Promise<Extraction> {
  const revised = hasRevisions(bytes);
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
      if (text.trim()) readable = true;
      pages.push(
        `## Page ${n}\n\n${text.trim()}${notes.length ? `\n\n### Annotations and form fields\n\n${notes.join('\n')}` : ''}`,
      );
      page.cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0)); // keep the chat page responsive
    }
    if (!readable) return { reason: 'no_text' };
    const meta = await doc.getMetadata().catch(() => null);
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
    walk(await doc.getOutline().catch(() => null));
    // Scanned but not copied into a sanitized file: XMP packet, all form fields, scripts.
    const fields = await doc.getFieldObjects().catch(() => null);
    const scripts = await doc.getJSActions().catch(() => null);
    const xmp = meta?.metadata?.getRaw();
    const extra = [
      typeof xmp === 'string' ? xmlEverything(xmp) : '',
      ...strings(fields),
      ...strings(scripts),
    ].join('\n');
    // JavaScript can assemble or hide content; earlier revisions (incremental updates) keep
    // replaced text in the file. Neither is inspected, so the original is never delivered.
    const active = Boolean(scripts && Object.keys(scripts).length) || (await doc.hasJSActions());
    const text = [
      pages.join('\n\n'),
      outline.length ? `## Outline\n\n${outline.join('\n')}` : '',
      props.length ? `## Document properties\n\n${props.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const garbled = isGarbled(text);
    return {
      format: 'pdf',
      text,
      extra,
      complete: !images && !embedded && !garbled && !active && !revised,
      reason:
        embedded || active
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
