import { refuse, needles, type Built, type CopyChange } from './copy';
import { absent, applyEdit, editsFor, emptyView, push, type View } from './textmap';

/**
 * Same-format copies of text files. CSV is parsed (RFC 4180) and rewritten cell by cell; JSON and
 * JSON Lines are tokenized losslessly and only the strings, keys and numbers holding a value are
 * rewritten; plain text (TXT, Markdown, logs…) is redacted line by line. The original encoding
 * (UTF-8 with or without BOM, UTF-16 LE/BE with BOM) and line endings are kept.
 */
export type TextFormat = 'csv' | 'json' | 'jsonl' | 'text';
type Encoding = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be';

export function decodeWith(bytes: Uint8Array): { text: string; encoding: Encoding } | null {
  const [a, b, c] = bytes;
  const encoding: Encoding =
    a === 0xef && b === 0xbb && c === 0xbf
      ? 'utf-8-bom'
      : a === 0xff && b === 0xfe
        ? 'utf-16le'
        : a === 0xfe && b === 0xff
          ? 'utf-16be'
          : 'utf-8';
  try {
    const text = new TextDecoder(encoding === 'utf-8-bom' ? 'utf-8' : encoding, {
      fatal: true,
    }).decode(bytes);
    return text.includes('\0') ? null : { text, encoding };
  } catch {
    return null;
  }
}
export function encodeAs(text: string, encoding: Encoding): Uint8Array {
  if (encoding.startsWith('utf-8')) {
    const body = new TextEncoder().encode(text);
    if (encoding === 'utf-8') return body;
    const out = new Uint8Array(body.length + 3);
    out.set([0xef, 0xbb, 0xbf]);
    out.set(body, 3);
    return out;
  }
  const out = new Uint8Array(2 + text.length * 2);
  const le = encoding === 'utf-16le';
  out.set(le ? [0xff, 0xfe] : [0xfe, 0xff]);
  for (let i = 0; i < text.length; i++) {
    const u = text.charCodeAt(i);
    out[2 + 2 * i] = le ? u & 0xff : u >> 8;
    out[3 + 2 * i] = le ? u >> 8 : u & 0xff;
  }
  return out;
}

// ---------------------------------------------------------------- CSV

export interface CsvField {
  value: string;
  quoted: boolean;
}
export interface Csv {
  delimiter: string;
  rows: { fields: CsvField[]; end: string }[];
}
/** Strict RFC 4180 parse (quotes only around whole fields, "" inside them). Null if invalid. */
export function parseCsv(text: string, delimiter: string): Csv | null {
  const rows: Csv['rows'] = [];
  let fields: CsvField[] = [];
  let i = 0;
  while (i <= text.length) {
    let value = '';
    let quoted = false;
    if (text[i] === '"') {
      quoted = true;
      i++;
      for (;;) {
        if (i >= text.length) return null; // unterminated quote
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += text[i++];
      }
    } else
      while (i < text.length && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') {
        if (text[i] === '"') return null; // a quote inside an unquoted field
        value += text[i++];
      }
    fields.push({ value, quoted });
    if (i >= text.length) {
      rows.push({ fields, end: '' });
      break;
    }
    if (text[i] === delimiter) {
      i++;
      continue;
    }
    const end = text.startsWith('\r\n', i) ? '\r\n' : text[i]!;
    if (end !== '\n' && end !== '\r' && end !== '\r\n') return null; // junk after a closing quote
    i += end.length;
    rows.push({ fields, end });
    fields = [];
    if (i === text.length) break;
  }
  return { delimiter, rows };
}
const needsQuotes = (v: string, d: string) => v.includes(d) || /["\r\n]/.test(v);
export const serializeCsv = (csv: Csv) =>
  csv.rows
    .map(
      (r) =>
        r.fields
          .map((f) =>
            f.quoted || needsQuotes(f.value, csv.delimiter)
              ? `"${f.value.replace(/"/g, '""')}"`
              : f.value,
          )
          .join(csv.delimiter) + r.end,
    )
    .join('');

/**
 * A file is CSV when its name or type says so AND it parses strictly into at least two columns,
 * the same number on every row. The delimiter comes from the content (tab for .tsv).
 */
export function detectCsv(text: string, name: string, type: string): Csv | null {
  const tsv = /\.tsv$/i.test(name) || /tab-separated/i.test(type);
  if (!tsv && !/\.csv$/i.test(name) && !/^text\/csv\b/i.test(type)) return null;
  for (const d of tsv ? ['\t'] : [',', ';', '\t', '|']) {
    const csv = parseCsv(text, d);
    if (!csv) continue;
    const counts = new Set(
      csv.rows.filter((r) => r.fields.length > 1 || r.fields[0]!.value).map((r) => r.fields.length),
    );
    if (counts.size === 1 && [...counts][0]! >= 2) return csv;
  }
  return null;
}

function sanitizeCsv(csv: Csv, terms: readonly string[], values: Set<string>) {
  // One logical text in reading order: cells separated by the delimiter, rows by line breaks.
  const cells: CsvField[] = [];
  const view = emptyView();
  for (const r of csv.rows) {
    r.fields.forEach((f, k) => {
      if (k) push(view, csv.delimiter);
      cells.push(f);
      push(view, f.value, cells.length - 1);
    });
    push(view, '\n');
  }
  const before = cells.map((c) => c.value);
  for (const [n, e] of editsFor([view], terms, values))
    cells[n]!.value = applyEdit(cells[n]!.value, e);
  // A replacement must never turn a cell into a spreadsheet formula.
  cells.forEach((c, k) => {
    if (/^[=+\-@\t\r]/.test(c.value) && c.value[0] !== before[k]![0]) refuse('unverified');
  });
  return serializeCsv(csv);
}

// ---------------------------------------------------------------- JSON

interface JsonToken {
  raw: string;
  kind: 'ws' | 'punct' | 'string' | 'number' | 'literal';
}
// JSON strings may not contain raw control characters, so the token excludes U+0000–U+001F.
const JSON_TOKEN =
  // eslint-disable-next-line no-control-regex
  /[ \t\n\r]+|[{}[\]:,]|"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/gy;
function jsonTokens(text: string): JsonToken[] | null {
  const out: JsonToken[] = [];
  JSON_TOKEN.lastIndex = 0;
  let at = 0;
  while (at < text.length) {
    JSON_TOKEN.lastIndex = at;
    const m = JSON_TOKEN.exec(text);
    if (!m) return null;
    const raw = m[0];
    const c = raw[0]!;
    out.push({
      raw,
      kind: /\s/.test(c)
        ? 'ws'
        : '{}[]:,'.includes(c)
          ? 'punct'
          : c === '"'
            ? 'string'
            : /[-\d]/.test(c)
              ? 'number'
              : 'literal',
    });
    at += raw.length;
  }
  return out;
}

interface JsonDoc {
  tokens: JsonToken[];
  /** Token indexes of keys, per object (in order). */
  objects: number[][];
  /** Token indexes of string values and numbers, in reading order with keys (for the view). */
  order: { token: number; key: boolean }[];
}
/** Parse (strictly, depth-limited) one JSON text into a lossless document. */
function parseJson(text: string): JsonDoc | null {
  const tokens = jsonTokens(text);
  if (!tokens) return null;
  const sig = tokens.map((t, i) => [t, i] as const).filter(([t]) => t.kind !== 'ws');
  const objects: number[][] = [];
  const order: JsonDoc['order'] = [];
  let k = 0;
  const value = (depth: number): boolean => {
    if (depth > 256) return false;
    const [t, i] = sig[k] ?? [];
    if (!t) return false;
    k++;
    if (t.kind === 'string' || t.kind === 'number') {
      order.push({ token: i!, key: false });
      return true;
    }
    if (t.kind === 'literal') return true;
    if (t.raw === '[') {
      if (sig[k]?.[0].raw === ']') return (k++, true);
      for (;;) {
        if (!value(depth + 1)) return false;
        const p = sig[k++]?.[0].raw;
        if (p === ']') return true;
        if (p !== ',') return false;
      }
    }
    if (t.raw === '{') {
      const keys: number[] = [];
      objects.push(keys);
      if (sig[k]?.[0].raw === '}') return (k++, true);
      for (;;) {
        const [key, ki] = sig[k++] ?? [];
        if (key?.kind !== 'string' || sig[k++]?.[0].raw !== ':') return false;
        keys.push(ki!);
        order.push({ token: ki!, key: true });
        if (!value(depth + 1)) return false;
        const p = sig[k++]?.[0].raw;
        if (p === '}') return true;
        if (p !== ',') return false;
      }
    }
    return false;
  };
  if (!value(0) || k !== sig.length) return null;
  return { tokens, objects, order };
}
export const isJson = (text: string) => /^\s*[{[]/.test(text) && parseJson(text) !== null;
/** JSON Lines: by name, and every non-empty line is a JSON object or array. */
export const isJsonl = (text: string, name: string) =>
  /\.(jsonl|ndjson)$/i.test(name) &&
  text.split(/\r?\n/).some((l) => l.trim()) &&
  text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .every((l) => /^\s*[{[]/.test(l) && parseJson(l) !== null);

function sanitizeJson(
  docs: JsonDoc[],
  terms: readonly string[],
  values: Set<string>,
  changes: Set<CopyChange>,
) {
  type Ref = { doc: JsonDoc; token: number; text: string; kind: 'string' | 'number' | 'key' };
  const nodes: Ref[] = [];
  const view = emptyView();
  for (const doc of docs) {
    for (const keys of doc.objects) {
      const decoded = keys.map((i) => JSON.parse(doc.tokens[i]!.raw) as string);
      if (new Set(decoded).size !== decoded.length) refuse('unsupported'); // ambiguous duplicate keys
    }
    for (const { token, key } of doc.order) {
      const t = doc.tokens[token]!;
      const text = t.kind === 'string' ? (JSON.parse(t.raw) as string) : t.raw;
      nodes.push({
        doc,
        token,
        text,
        kind: key ? 'key' : t.kind === 'string' ? 'string' : 'number',
      });
      push(view, text, nodes.length - 1);
      push(view, key ? ': ' : '\n');
    }
    push(view, '\n');
  }
  const replaced = new Map<Ref, string>();
  for (const [n, e] of editsFor([view], terms, values))
    replaced.set(nodes[n]!, applyEdit(nodes[n]!.text, e));
  for (const [ref, text] of replaced) {
    // A sensitive number becomes a placeholder string: JSON has no other way to hold it.
    if (ref.kind === 'number') changes.add('numbers_to_text');
    ref.doc.tokens[ref.token] = { raw: JSON.stringify(text), kind: 'string' };
  }
  // Redaction can make two keys of one object equal: the later ones get " (2)", " (3)"…
  for (const doc of docs)
    for (const keys of doc.objects) {
      const seen = new Set<string>();
      for (const i of keys) {
        const base = JSON.parse(doc.tokens[i]!.raw) as string;
        let key = base;
        for (let n = 2; seen.has(key); n++) key = `${base} (${n})`;
        if (key !== base) {
          doc.tokens[i] = { raw: JSON.stringify(key), kind: 'string' };
          changes.add('keys_renamed');
        }
        seen.add(key);
      }
    }
  return docs.map((d) => d.tokens.map((t) => t.raw).join(''));
}

/** Every key, string and number of a parsed JSON value. */
function jsonTexts(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string' || typeof value === 'number') out.push(String(value));
  else if (Array.isArray(value)) value.forEach((v) => jsonTexts(v, out));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      jsonTexts(v, out);
    }
  return out;
}

// ---------------------------------------------------------------- entry point

export function sanitizeText(
  bytes: Uint8Array,
  format: TextFormat,
  name: string,
  type: string,
  terms: readonly string[],
  known: readonly string[] = [],
): Built {
  const decoded = decodeWith(bytes) ?? refuse('unsupported');
  const { text, encoding } = decoded!;
  const values = new Set(known);
  const changes = new Set<CopyChange>();
  let output: string;
  if (format === 'csv') {
    const csv = detectCsv(text, name, type) ?? refuse('unsupported');
    output = sanitizeCsv(csv!, terms, values);
  } else if (format === 'json' || format === 'jsonl') {
    const lines = format === 'jsonl' ? text.split(/(\r?\n)/) : [text];
    const docs = lines.map((l, i) =>
      format === 'jsonl' && (i % 2 === 1 || !l.trim())
        ? null
        : (parseJson(l) ?? refuse('unsupported')),
    );
    const rewritten = sanitizeJson(
      docs.filter((d): d is JsonDoc => d !== null),
      terms,
      values,
      changes,
    );
    let k = 0;
    output = lines.map((l, i) => (docs[i] ? rewritten[k++]! : l)).join('');
  } else {
    // Plain text: lines are nodes, line breaks are separators (so wrapped values are rejoined).
    const parts = text.split(/(\r\n|\n|\r)/);
    const view: View = emptyView();
    parts.forEach((p, i) => push(view, i % 2 ? '\n' : p, i % 2 ? -1 : i));
    const edits = editsFor([view], terms, values);
    output = parts.map((p, i) => (edits.has(i) ? applyEdit(p, edits.get(i)!) : p)).join('');
  }
  const out = encodeAs(output, encoding);
  verifyText(out, format, name, type, values);
  return { bytes: out, changes: [...changes], values: [...values] };
}

/** Independent check: the output decodes, parses as its format, and holds no replaced value. */
export function verifyText(
  bytes: Uint8Array,
  format: TextFormat,
  name: string,
  type: string,
  values: Iterable<string>,
) {
  const text = decodeWith(bytes)?.text ?? refuse('unverified');
  const texts = [text!];
  if (format === 'csv') {
    const csv = detectCsv(text!, name, type) ?? refuse('unverified');
    const cells = csv!.rows.flatMap((r) => r.fields.map((f) => f.value));
    texts.push(cells.join(''));
  } else if (format === 'json' || format === 'jsonl') {
    const docs = format === 'json' ? [text!] : text!.split(/\r?\n/).filter((l) => l.trim());
    for (const d of docs) {
      try {
        texts.push(jsonTexts(JSON.parse(d)).join(''));
      } catch {
        refuse('unverified');
      }
    }
  }
  if (!absent(texts, needles(values))) refuse('unverified');
}
