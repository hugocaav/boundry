import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { LIMITS } from './limits';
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
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
/** Fonts without Unicode mappings extract as U+FFFD or private-use glyphs: values could hide there. */
export const isGarbled = (text: string) =>
  text.includes(String.fromCharCode(0xfffd)) || /\p{Co}/u.test(text);

export async function extractPdf(bytes: Uint8Array): Promise<Extraction> {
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
        const contents = (a.contentsObj as { str?: unknown } | undefined)?.str;
        const title = (a.titleObj as { str?: unknown } | undefined)?.str;
        for (const v of [contents, title, a.fieldValue, a.url]) if (str(v)) notes.push(v as string);
      }
      if (text.trim()) readable = true;
      pages.push(
        `## Page ${n}\n\n${text.trim()}${notes.length ? `\n\n### Annotations and form fields\n\n${notes.join('\n')}` : ''}`,
      );
      page.cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0)); // keep the chat page responsive
    }
    const info = (await doc.getMetadata().catch(() => null))?.info as
      Record<string, unknown> | undefined;
    const props = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer']
      .map((k) => (str(info?.[k]) ? `${k}: ${info![k] as string}` : ''))
      .filter(Boolean);
    if (!readable) return { reason: 'no_text' };
    const text =
      pages.join('\n\n') +
      (props.length ? `\n\n## Document properties\n\n${props.join('\n')}` : '');
    const garbled = isGarbled(text);
    return {
      format: 'pdf',
      text,
      complete: !images && !embedded && !garbled,
      reason: embedded ? 'embedded' : images ? 'images' : garbled ? 'unreadable' : undefined,
    };
  } finally {
    await task.destroy();
  }
}
