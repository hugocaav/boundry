import { unzipSync, type UnzipFileInfo } from 'fflate';
import { expired, LIMITS, pause, type Budget } from './limits';
import type { Extraction } from './types';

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

const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e: string) => {
    const lower = e.toLowerCase();
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'amp') return '&';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    const code = lower.startsWith('#x')
      ? parseInt(lower.slice(2), 16)
      : parseInt(lower.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });

const attributes = (source: string): Record<string, string> =>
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

/** Text of one XML part with paragraph, row and cell boundaries kept. Runs are concatenated. */
export function xmlText(xml: string, everyTextNode = false): string {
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
      if (inText || everyTextNode) out += decodeXml(chars);
      continue;
    }
    if (TEXT_TAGS.has(tag!)) inText = !closing && !selfClosing;
    if (tag === 'w:tab' || (closing && (tag === 'w:tc' || tag === 'c'))) out += '\t';
    else if (tag === 'w:br' || tag === 'w:cr' || tag === 'a:br') out += '\n';
    else if (closing && /^(w:p|a:p|row|w:tr|si|vt:lpwstr)$/.test(tag!)) out += '\n';
    else if (everyTextNode && closing) out += '\n';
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
      : /^utf-?16(le|be)?$/.test(name)
        ? 'utf-16'
        : 'other';
    if (family === 'other' || !encoding.startsWith(family)) return null;
  }
  return text;
}

export async function extractOoxml(bytes: Uint8Array, budget: Budget): Promise<Extraction> {
  // Pass 1: read the central directory only. Nothing is inflated until every limit has passed.
  const listed: UnzipFileInfo[] = [];
  try {
    unzipSync(bytes, {
      filter: (f: UnzipFileInfo) => {
        if (listed.length <= LIMITS.maxZipEntries) listed.push(f);
        return false;
      },
    });
  } catch {
    return { reason: 'malformed' };
  }
  if (listed.length > LIMITS.maxZipEntries) return { reason: 'too_large' };
  const uninspectable: string[] = [];
  const partNames: string[] = [];
  let total = 0;
  for (const f of listed) {
    if (/(^|\/)\.\.(\/|$)|^[/\\]|\\/.test(f.name)) return { reason: 'malformed' };
    if (!/\.(xml|rels)$/i.test(f.name)) {
      if (!f.name.endsWith('/')) uninspectable.push(f.name);
      continue;
    }
    // Two entries with one name: readers disagree on which one counts.
    if (partNames.includes(f.name)) return { reason: 'malformed' };
    if (f.originalSize > LIMITS.maxZipEntryBytes) return { reason: 'too_large' };
    if (
      f.originalSize > 1_000_000 &&
      f.originalSize / Math.max(f.size, 1) > LIMITS.maxCompressionRatio
    )
      return { reason: 'too_large' };
    total += f.originalSize;
    if (total > LIMITS.maxZipTotalBytes) return { reason: 'too_large' };
    partNames.push(f.name);
  }
  const kind = partNames.map((n) => MAIN[n]).find(Boolean);
  if (!kind || !partNames.includes('[Content_Types].xml')) return { reason: 'archive' };
  // Pass 2: inflate and decode one part at a time, so the deadline and the extracted-size limit
  // are enforced between parts and the page gets a chance to breathe.
  const parts = new Map<string, string>();
  let yielded = Date.now();
  for (const name of partNames) {
    if (expired(budget)) return { reason: 'timeout' };
    let raw: Uint8Array | undefined;
    try {
      raw = unzipSync(bytes, { filter: (f) => f.name === name })[name];
    } catch {
      return { reason: 'malformed' };
    }
    const decoded = raw ? decodeXmlPart(raw) : null;
    if (decoded === null) uninspectable.push(name);
    else {
      budget.chars += decoded.length;
      if (budget.chars > LIMITS.maxExtractedChars) return { reason: 'too_large' };
      parts.set(name, decoded);
    }
    if (Date.now() - yielded > 16) {
      await pause();
      yielded = Date.now();
    }
  }
  const undecodable = partNames.some((n) => !parts.has(n));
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
  // footers, notes, comments, glossary, custom XML; document properties last.
  const rank = (n: string) =>
    n === main ? 0 : /^(ppt\/slides|xl\/worksheets)\//.test(n) ? 1 : PROPERTY_PARTS.test(n) ? 3 : 2;
  const sections: string[] = [];
  for (const name of names
    .filter((n) => /\.xml$/i.test(n) && n !== '[Content_Types].xml' && n !== 'xl/sharedStrings.xml')
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.replace(/\d+\.xml$/, '').localeCompare(b.replace(/\d+\.xml$/, ''), 'en') ||
        order(a) - order(b),
    )) {
    const xml = read(name);
    const text = (
      /^xl\/worksheets\//.test(name)
        ? sheetText(xml, shared)
        : PROPERTY_PARTS.test(name) || name.startsWith('customXml/')
          ? xmlText(xml, true)
          : xmlText(xml)
    ).trim();
    if (text) sections.push(`## ${name}\n\n${text}`);
  }
  // External hyperlink targets live in relationship parts (attribute order and quotes vary).
  const links = names
    .filter((n) => n.endsWith('.rels'))
    .flatMap((n) => [...read(n).matchAll(/<Relationship\b([^>]*)>/g)])
    .map((m) => attributes(m[1]!))
    .filter((a) => a.TargetMode === 'External' && a.Target)
    .map((a) => a.Target!);
  if (links.length) sections.push(`## Links\n\n${links.join('\n')}`);
  if (kind === 'xlsx' && shared.length) sections.push(`## Shared strings\n\n${shared.join('\n')}`);
  const text = sections.join('\n\n');
  const macro = uninspectable.some((n) => /vbaProject\.bin$/i.test(n));
  const foreign = uninspectable.some((n) => !/\.(xml|rels)$/i.test(n));
  // OOXML never needs a DTD; a part that declares one could expand entities we do not.
  for (const n of names) if (/\.(xml|rels)$/i.test(n) && hasDoctype(read(n))) uninspectable.push(n);
  return {
    format: kind,
    text,
    // Fail closed on what the readable rendition leaves out: every character, CDATA, comment and
    // attribute value of every inspected part (alt text, field instructions, hidden properties…).
    extra: names
      .filter((n) => /\.(xml|rels)$/i.test(n))
      .map((n) => xmlEverything(read(n)))
      .join('\n'),
    complete: uninspectable.length === 0,
    reason: !uninspectable.length
      ? undefined
      : macro
        ? 'macros'
        : undecodable && !foreign
          ? 'unreadable'
          : 'embedded',
  };
}
