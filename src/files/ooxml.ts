import { unzipSync, type UnzipFileInfo } from 'fflate';
import { LIMITS } from './limits';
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

/** Every piece of character data, CDATA, comment and attribute value, one per line (for scanning). */
export function xmlEverything(xml: string): string {
  const out: string[] = [];
  for (const m of xml.matchAll(
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--([\s\S]*?)-->|<[?!][^>]*>|<\/?[\w:.-]+([^>]*)>|([^<]+)/g,
  )) {
    const [, cdata, comment, attrs, chars] = m;
    const pieces =
      cdata !== undefined || comment !== undefined
        ? [(cdata ?? comment)!]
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
  // Declarations, processing instructions and comments (<?…?>, <!…>) are skipped.
  for (const m of xml.matchAll(/<[?!][^>]*>|<(\/?)([\w:.-]+)[^>]*?(\/?)>|([^<]+)/g)) {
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

export function extractOoxml(bytes: Uint8Array): Extraction {
  let entries = 0;
  let total = 0;
  let violation: Extraction['reason'];
  const uninspectable: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      // Decide from the central directory BEFORE inflating anything.
      filter: (f: UnzipFileInfo) => {
        entries++;
        if (entries > LIMITS.maxZipEntries) violation = 'too_large';
        if (/(^|\/)\.\.(\/|$)|^[/\\]|\\/.test(f.name)) violation = 'malformed';
        const isPart = /\.(xml|rels)$/i.test(f.name);
        if (!isPart) {
          if (!f.name.endsWith('/')) uninspectable.push(f.name);
          return false;
        }
        if (f.originalSize > LIMITS.maxZipEntryBytes) violation = 'too_large';
        if (
          f.originalSize > 1_000_000 &&
          f.originalSize / Math.max(f.size, 1) > LIMITS.maxCompressionRatio
        )
          violation = 'too_large';
        total += f.originalSize;
        if (total > LIMITS.maxZipTotalBytes) violation = 'too_large';
        return !violation;
      },
    });
  } catch {
    return { reason: 'malformed' };
  }
  if (violation) return { reason: violation };
  const names = Object.keys(files);
  const kind = names.map((n) => MAIN[n]).find(Boolean);
  if (!kind || !files['[Content_Types].xml']) return { reason: 'archive' };
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const read = (n: string) => decoder.decode(files[n]);
  const shared =
    kind === 'xlsx' && files['xl/sharedStrings.xml']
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
    reason: uninspectable.length ? (macro ? 'macros' : 'embedded') : undefined,
  };
}
