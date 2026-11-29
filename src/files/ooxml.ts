import { expired, LIMITS, pause, type Budget } from './limits';
import { hasHiddenPromptInjection } from './injection';
import type { Extraction } from './types';
import { decodeXml, parseXml } from './xml';
import { listZip, readEntry, ZipError } from './zip';

type Kind = 'docx' | 'xlsx' | 'pptx';
const MAIN: Record<string, Kind> = {
  'word/document.xml': 'docx',
  'xl/workbook.xml': 'xlsx',
  'ppt/presentation.xml': 'pptx',
};
// Elements whose character data is user-visible (or hidden-but-present) content.
const TEXT_TAGS = new Set([
  'w:t', // Word text
  'w:delText', // tracked deletion: still in the file, so it is scanned
  'w:instrText', // field codes, e.g. HYPERLINK "…"
  'a:t', // DrawingML text (PowerPoint, shapes, charts)
  't', // Excel strings
  'v', // Excel cell values (numbers such as card numbers live here)
]);
const PROPERTY_PARTS = /^docProps\/(core|app|custom)\.xml$/;

export { decodeXml };

export const attributes = (source: string): Record<string, string> =>
  Object.fromEntries(
    [...source.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [
      a[1]!,
      decodeXml(a[2] ?? a[3] ?? ''),
    ]),
  );

// Tag attributes, quote-aware: a ">" inside a quoted value does not end the tag.
const ATTRS = `((?:"[^"]*"|'[^']*'|[^'">])*)`;
const EVERYTHING = new RegExp(
  `<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|<!--([\\s\\S]*?)-->|<[?!]${ATTRS}>|<\\/?[\\w:.-]+${ATTRS}>|([^<]+)`,
  'g',
);
/** DTDs can define entities that other readers expand; such a part cannot be fully inspected. */
export const hasDoctype = (xml: string) => /<!(DOCTYPE|ENTITY)\b/i.test(xml);

/**
 * Every piece of character data, CDATA, comment, processing instruction / declaration content and
 * attribute value, one per line (for scanning).
 */
export function xmlEverything(xml: string): string {
  const out: string[] = [];
  for (const m of xml.matchAll(EVERYTHING)) {
    const [, cdata, comment, declaration, attrs, chars] = m;
    const pieces =
      cdata !== undefined || comment !== undefined || declaration !== undefined
        ? [(cdata ?? comment ?? declaration)!]
        : chars !== undefined
          ? [decodeXml(chars)]
          : Object.values(attributes(attrs ?? ''));
    for (const p of pieces) if (p.trim()) out.push(p.trim());
  }
  return out.join('\n');
}

/**
 * Word stores a legacy copy of drawings on VML shapes as `o:gfxdata`: a base64 zip of DrawingML.
 * Its XML is scanned in place of the base64 (which is noise to the detector). Data that cannot be
 * decoded leaves the part partly uninspected (`ok` false).
 */
export function unpackGfxdata(xml: string): { rest: string; inner: string[]; ok: boolean } {
  const inner: string[] = [];
  let ok = true;
  const rest = xml.replace(
    /\bo:gfxdata\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
    (_m, dq?: string, sq?: string) => {
      try {
        const binary = atob(decodeXml(dq ?? sq ?? '').replace(/\s+/g, ''));
        const zip = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        const entries = listZip(zip);
        if (entries.reduce((n, e) => n + e.originalSize, 0) > 1_000_000) throw new Error();
        for (const entry of entries) {
          const name = entry.name;
          const decoded = XML_PART.test(name) ? decodeXmlPart(readEntry(zip, entry)) : null;
          if (decoded === null || hasDoctype(decoded)) ok = false;
          // Word-generated base64 hashes of the shape, not content: kept out of the secret scan.
          else inner.push(decoded.replace(/\b(?:shape|text)CheckSum\s*=\s*"[^"]*"/g, ''));
        }
      } catch {
        ok = false;
      }
      return '';
    },
  );
  return { rest, inner, ok };
}

/** Text of one XML part with paragraph, row and cell boundaries kept. Runs are concatenated. */
export function xmlText(xml: string): string {
  let out = '';
  let inText = false;
  // Declarations, processing instructions and comments (<?…?>, <!…>) are skipped here (they are
  // scanned by xmlEverything); attribute values may contain ">".
  for (const m of xml.matchAll(
    /<[?!](?:"[^"]*"|'[^']*'|[^'">])*>|<(\/?)([\w:.-]+)(?:"[^"]*"|'[^']*'|[^'">/])*(\/?)>|([^<]+)/g,
  )) {
    const [, closing, tag, selfClosing, chars] = m;
    if (tag === undefined && chars === undefined) continue;
    if (chars !== undefined) {
      if (inText) out += decodeXml(chars);
      continue;
    }
    if (TEXT_TAGS.has(tag!)) inText = !closing && !selfClosing;
    if (tag === 'w:tab' || (closing && (tag === 'w:tc' || tag === 'c'))) out += '\t';
    else if (tag === 'w:br' || tag === 'w:cr' || tag === 'a:br') out += '\n';
    else if (tag === 'w:noBreakHyphen') out += '-';
    else if (closing && /^(w:p|a:p|row|w:tr|si)$/.test(tag!)) out += '\n';
  }
  // A cell's paragraph break is not a row break: "Card\n\t4111…\n\t\n" → "Card\t4111…\n".
  return out
    .replace(/\n+\t/g, '\t')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** Excel stores most strings once in sharedStrings.xml; cells with t="s" hold an index. */
function sheetText(xml: string, shared: string[]): string {
  return xmlText(
    xml.replace(
      /<c\b([^>]*\bt="s"[^>]*)>\s*<v>(\d+)<\/v>/g,
      (_m, attrs: string, i: string) =>
        `<c${attrs}><t>${(shared[Number(i)] ?? '').replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</t>`,
    ),
  );
}

const order = (name: string) => {
  const n = /(\d+)\.xml$/.exec(name);
  return n ? Number(n[1]) : 0;
};

/**
 * Decode one XML part. Supported: UTF-8 (optional BOM) and UTF-16 LE/BE (BOM, or recognisable from
 * the first "<?"). Invalid bytes, or an encoding declaration that disagrees with the bytes or names
 * anything else, return null: the part is then unreadable, never "inspected".
 */
export function decodeXmlPart(bytes: Uint8Array): string | null {
  const b = (i: number) => bytes[i];
  let encoding: 'utf-8' | 'utf-16le' | 'utf-16be' = 'utf-8';
  if (b(0) === 0xff && b(1) === 0xfe) encoding = 'utf-16le';
  else if (b(0) === 0xfe && b(1) === 0xff) encoding = 'utf-16be';
  else if (b(0) === 0x3c && b(1) === 0x00) encoding = 'utf-16le';
  else if (b(0) === 0x00 && b(1) === 0x3c) encoding = 'utf-16be';
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (text.includes('\0')) return null;
  const declared = /^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([^"']*)["']/i.exec(text.slice(0, 200));
  if (declared) {
    const name = declared[1]!.toLowerCase();
    const family = /^(utf-?8|us-ascii|ascii)$/.test(name)
      ? 'utf-8'
      : /^utf-?16le$/.test(name)
        ? 'utf-16le' // an explicit byte order must match the bytes
        : /^utf-?16be$/.test(name)
          ? 'utf-16be'
          : /^utf-?16$/.test(name)
            ? 'utf-16'
            : 'other';
    if (family === 'other' || !encoding.startsWith(family)) return null;
  }
  return text;
}

/** XML parts of an Office package (VML drawings, e.g. Excel comment shapes, are XML too). */
export const XML_PART = /\.(xml|rels|vml)$/i;
/**
 * Parts that only serve previews and printing, never inspected: the thumbnail is a picture of the
 * first page (possibly of an earlier version; reading it would need OCR) and printer settings are
 * an opaque driver structure (DEVMODE). Copies drop both.
 */
export const THUMBNAIL = /^docProps\/thumbnail\.\w+$/i;
export const PRINTER = /\/printerSettings\/[^/]+\.bin$/i;
/** Pictures stored in the package (copies drop them with every reference). */
export const PICTURE = /\/media\/[^/]+\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|svg|webp|ico)$/i;

export async function extractOoxml(bytes: Uint8Array, budget: Budget): Promise<Extraction> {
  // Pass 1: the central directory only (strict, see zip.ts). Nothing is inflated yet.
  let listed;
  try {
    listed = listZip(bytes);
  } catch (e) {
    return { reason: e instanceof ZipError && e.reason !== 'timeout' ? e.reason : 'malformed' };
  }
  const uninspectable: string[] = [];
  const partNames: string[] = [];
  for (const f of listed) {
    if (XML_PART.test(f.name)) partNames.push(f.name);
    else uninspectable.push(f.name);
  }
  const kind = partNames.map((n) => MAIN[n]).find(Boolean);
  if (!kind || !partNames.includes('[Content_Types].xml')) return { reason: 'archive' };
  // Pass 2: inflate (actual sizes counted) and decode one part at a time, so the deadline and the
  // extracted-size limit are enforced between parts and the page gets a chance to breathe.
  const parts = new Map<string, string>();
  const illFormed = new Set<string>();
  let yielded = Date.now();
  let total = 0;
  for (const entry of listed.filter((f) => XML_PART.test(f.name))) {
    const name = entry.name;
    if (expired(budget)) return { reason: 'timeout' };
    let raw: Uint8Array;
    try {
      raw = readEntry(bytes, entry, budget);
    } catch (e) {
      return { reason: e instanceof ZipError ? e.reason : 'malformed' };
    }
    total += raw.length;
    if (total > LIMITS.maxZipTotalBytes) return { reason: 'too_large' };
    const decoded = decodeXmlPart(raw);
    if (decoded === null) uninspectable.push(name);
    else {
      budget.chars += decoded.length;
      if (budget.chars > LIMITS.maxExtractedChars) return { reason: 'too_large' };
      parts.set(name, decoded);
      // Readers disagree about XML that is not well-formed: its text is still scanned below, but
      // the part does not count as inspected.
      try {
        parseXml(decoded);
      } catch {
        illFormed.add(name);
      }
    }
    if (Date.now() - yielded > 16) {
      await pause();
      yielded = Date.now();
    }
  }
  const names = [...parts.keys()];
  const read = (n: string) => parts.get(n) ?? '';
  const shared =
    kind === 'xlsx' && parts.has('xl/sharedStrings.xml')
      ? [...read('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) =>
          xmlText(m[1]!).replace(/\n+$/, ''),
        )
      : [];
  const main = Object.keys(MAIN).find((n) => MAIN[n] === kind)!;
  // Body parts first (in slide/sheet order), then everything else that holds text: headers,
  // footers, notes, comments, glossary. Document properties, custom XML and link targets are not
  // document text: they are scanned only as hidden content (`extra`), so they never appear in a
  // text copy and a value Word also stores as a link target is not counted twice.
  const rank = (n: string) => (n === main ? 0 : /^(ppt\/slides|xl\/worksheets)\//.test(n) ? 1 : 2);
  const sections: string[] = [];
  for (const name of names
    .filter(
      (n) =>
        /\.xml$/i.test(n) &&
        n !== '[Content_Types].xml' &&
        n !== 'xl/sharedStrings.xml' &&
        !PROPERTY_PARTS.test(n) &&
        !n.startsWith('customXml/'),
    )
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.replace(/\d+\.xml$/, '').localeCompare(b.replace(/\d+\.xml$/, ''), 'en') ||
        order(a) - order(b),
    )) {
    const xml = read(name);
    const text = (/^xl\/worksheets\//.test(name) ? sheetText(xml, shared) : xmlText(xml)).trim();
    // Word text copies carry no part names; sheet and slide names help orient a reader.
    if (text) sections.push(kind === 'docx' ? text : `## ${name}\n\n${text}`);
  }
  const text = sections.join('\n\n');
  // Fail closed on what the readable rendition leaves out: every character, CDATA, comment and
  // attribute value of every inspected part (alt text, field instructions, hidden properties…),
  // including the decoded legacy drawing copies. Shared strings are counted where cells use them;
  // each one, used or not, is also scanned whole (rich-text runs joined) as hidden content, so a
  // value is not counted twice.
  const hidden: string[] = [shared.join('\n')];
  for (const n of names) {
    const { rest, inner, ok } = unpackGfxdata(read(n));
    if (!ok) uninspectable.push(`${n}#gfxdata`);
    hidden.push(xmlEverything(rest), ...inner.map(xmlEverything));
  }
  // OOXML never needs a DTD; a part that declares one could expand entities we do not.
  let hiddenInjection = false;
  for (const n of names) {
    const content = read(n);
    if (hasDoctype(content) || illFormed.has(n)) uninspectable.push(n);
    if (!hiddenInjection && hasHiddenPromptInjection(content)) hiddenInjection = true;
  }
  // The reason names the most significant gap: content beyond the preview parts comes first.
  const gaps = uninspectable.filter((n) => !THUMBNAIL.test(n) && !PRINTER.test(n));
  return {
    format: kind,
    text,
    extra: hidden.join('\n'),
    complete: uninspectable.length === 0 && !hiddenInjection,
    uninspected: uninspectable,
    reason: hiddenInjection
      ? 'hidden_injection'
      : !uninspectable.length
        ? undefined
        : !gaps.length
          ? 'preview'
          : gaps.some((n) => /vbaProject\.bin$/i.test(n))
            ? 'macros'
            : gaps.every((n) => XML_PART.test(n))
              ? 'unreadable'
              : gaps.every((n) => PICTURE.test(n))
                ? 'images'
                : 'embedded',
  };
}
