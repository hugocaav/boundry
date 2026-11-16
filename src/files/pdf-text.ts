import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFContext,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { Encodings, Font } from '@cantoo/pdf-lib/standard-fonts';
import { refuse } from './copy';
import { emptyView, push, type View } from './textmap';

/**
 * The PDF text layer of the supported subset, read directly from content streams so every
 * glyph's position in the file is known: simple fonts (Type1/TrueType with WinAnsi, MacRoman or
 * Standard encoding, Differences or a ToUnicode map) and Identity-H composite fonts with a
 * ToUnicode map. Anything else (Type3 fonts, unknown glyph names, other CMaps, text inside form
 * XObjects, inline images) is outside the subset: the caller refuses the copy.
 */

// ------------------------------------------------------------ content streams

export type Operand =
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'str'; v: number[] }
  | { t: 'arr'; v: Operand[] }
  | { t: 'dict'; v: Operand[] }
  | { t: 'kw'; v: string };
export interface Op {
  op: string;
  args: Operand[];
  start: number;
  end: number;
}
const WS = /[\0\t\n\f\r ]/;
const DELIM = /[()<>[\]{}/%]/;

/** Lex a content stream (latin1 string) into operators with their exact source spans. */
export function parseContent(src: string): Op[] {
  let i = 0;
  const skip = () => {
    for (;;) {
      while (i < src.length && WS.test(src[i]!)) i++;
      if (src[i] !== '%') return;
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
    }
  };
  const value = (): Operand | null => {
    skip();
    const c = src[i];
    if (c === undefined) return null;
    if (c === '(') {
      const out: number[] = [];
      let depth = 1;
      i++;
      while (i < src.length) {
        const ch = src[i++]!;
        if (ch === '\\') {
          const e = src[i++]!;
          const map: Record<string, number> = {
            n: 10,
            r: 13,
            t: 9,
            b: 8,
            f: 12,
            '(': 40,
            ')': 41,
            '\\': 92,
          };
          if (e in map) out.push(map[e]!);
          else if (/[0-7]/.test(e)) {
            let oct = e;
            while (oct.length < 3 && /[0-7]/.test(src[i] ?? '')) oct += src[i++];
            out.push(parseInt(oct, 8) & 0xff);
          } else if (e === '\r') {
            if (src[i] === '\n') i++;
          } else if (e !== '\n') out.push(e.charCodeAt(0));
          continue;
        }
        if (ch === '(') depth++;
        if (ch === ')' && --depth === 0) return { t: 'str', v: out };
        out.push(ch.charCodeAt(0) & 0xff);
      }
      return refuse('unsupported');
    }
    if (c === '<' && src[i + 1] === '<') {
      i += 2;
      const items: Operand[] = [];
      for (;;) {
        skip();
        if (src.startsWith('>>', i)) {
          i += 2;
          return { t: 'dict', v: items };
        }
        const v = value();
        if (!v) return refuse('unsupported');
        items.push(v);
      }
    }
    if (c === '<') {
      const close = src.indexOf('>', i);
      if (close < 0) return refuse('unsupported');
      let hex = src.slice(i + 1, close).replace(/\s+/g, '');
      if (!/^[0-9a-fA-F]*$/.test(hex)) return refuse('unsupported');
      if (hex.length % 2) hex += '0';
      i = close + 1;
      return { t: 'str', v: hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? [] };
    }
    if (c === '[') {
      i++;
      const items: Operand[] = [];
      for (;;) {
        skip();
        if (src[i] === ']') {
          i++;
          return { t: 'arr', v: items };
        }
        const v = value();
        if (!v) return refuse('unsupported');
        items.push(v);
      }
    }
    if (c === '/') {
      let j = i + 1;
      while (j < src.length && !WS.test(src[j]!) && !DELIM.test(src[j]!)) j++;
      const name = src.slice(i + 1, j);
      i = j;
      return { t: 'name', v: name };
    }
    if (c === ')' || c === '>' || c === ']' || c === '{' || c === '}') return refuse('unsupported');
    let j = i;
    while (j < src.length && !WS.test(src[j]!) && !DELIM.test(src[j]!)) j++;
    const word = src.slice(i, j);
    i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: 'num', v: Number(word) };
    return { t: 'kw', v: word };
  };
  const ops: Op[] = [];
  let args: Operand[] = [];
  let start = -1;
  for (;;) {
    skip();
    if (i >= src.length) break;
    if (start < 0) start = i;
    const v = value();
    if (!v) break;
    if (v.t === 'kw' && !['true', 'false', 'null'].includes(v.v)) {
      if (v.v === 'BI' || v.v === 'ID' || v.v === 'EI') refuse('images'); // inline image data
      ops.push({ op: v.v, args, start, end: i });
      args = [];
      start = -1;
    } else args.push(v);
  }
  if (args.length) refuse('unsupported');
  return ops;
}

const hex = (bytes: number[]) => `<${bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}>`;
const num = (n: number) => (Math.abs(n) < 1e-6 ? '0' : Number(n.toFixed(4)).toString());
export function serialize(v: Operand): string {
  switch (v.t) {
    case 'num':
      return num(v.v);
    case 'name':
      return `/${v.v}`;
    case 'str':
      return hex(v.v);
    case 'arr':
      return `[${v.v.map(serialize).join(' ')}]`;
    case 'dict':
      return `<<${v.v.map(serialize).join(' ')}>>`;
    case 'kw':
      return v.v;
  }
}

// ------------------------------------------------------------ fonts

const latin1 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return s;
};
export const streamText = (ctx: PDFContext, obj: PDFObject | undefined): string => {
  const s = obj instanceof PDFRef ? ctx.lookup(obj) : obj;
  if (s instanceof PDFRawStream) {
    try {
      return latin1(decodePDFRawStream(s).decode());
    } catch {
      return refuse('unsupported'); // a filter pdf-lib cannot decode
    }
  }
  if (s instanceof PDFStream)
    return latin1((s as unknown as { getContents(): Uint8Array }).getContents());
  return refuse('unsupported');
};

const cp1252 = new TextDecoder('windows-1252');
const mac = new TextDecoder('macintosh');
const fromBytes = (d: TextDecoder, code: number) => d.decode(new Uint8Array([code]));
const standard = (code: number) =>
  code === 0x27
    ? '’'
    : code === 0x60
      ? '‘'
      : code >= 32 && code < 127
        ? String.fromCharCode(code)
        : null;
// Glyph names Office, Chrome and common producers use in Differences arrays.
const NAMED: Record<string, string> = {
  space: ' ',
  exclam: '!',
  quotedbl: '"',
  numbersign: '#',
  dollar: '$',
  percent: '%',
  ampersand: '&',
  quotesingle: "'",
  parenleft: '(',
  parenright: ')',
  asterisk: '*',
  plus: '+',
  comma: ',',
  hyphen: '-',
  period: '.',
  slash: '/',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  colon: ':',
  semicolon: ';',
  less: '<',
  equal: '=',
  greater: '>',
  question: '?',
  at: '@',
  bracketleft: '[',
  backslash: '\\',
  bracketright: ']',
  asciicircum: '^',
  underscore: '_',
  grave: '`',
  braceleft: '{',
  bar: '|',
  braceright: '}',
  asciitilde: '~',
  endash: '–',
  emdash: '—',
  quoteleft: '‘',
  quoteright: '’',
  quotedblleft: '“',
  quotedblright: '”',
  bullet: '•',
  ellipsis: '…',
  nbspace: ' ',
  fi: 'fi',
  fl: 'fl',
  minus: '−',
  periodcentered: '·',
};
function glyphUnicode(name: string): string | null {
  if (/^[A-Za-z]$/.test(name)) return name;
  if (NAMED[name] !== undefined) return NAMED[name]!;
  const uni = /^uni([0-9A-F]{4})+$/.exec(name) ? name.slice(3).match(/.{4}/g)! : null;
  if (uni) return String.fromCharCode(...uni.map((h) => parseInt(h, 16)));
  const u = /^u([0-9A-F]{4,6})$/.exec(name);
  if (u) return String.fromCodePoint(parseInt(u[1]!, 16));
  // Accented Latin names (eacute, Ntilde, …) via the WinAnsi table of the standard fonts.
  for (let c = 0xc0; c <= 0xff; c++) {
    const ch = String.fromCharCode(c);
    if (
      Encodings.WinAnsi.canEncodeUnicodeCodePoint(c) &&
      Encodings.WinAnsi.encodeUnicodeCodePoint(c).name === name
    )
      return ch;
  }
  return null;
}

/** A ToUnicode CMap: code length and code → text. */
function parseCMap(text: string): { bytes: 1 | 2; map: Map<number, string> } {
  const spaces = [...text.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)].flatMap(
    (m) => [...m[1]!.matchAll(/<([0-9a-fA-F]+)>/g)].map((h) => h[1]!.length / 2),
  );
  const sizes = new Set(spaces);
  if (sizes.size !== 1 || !(sizes.has(1) || sizes.has(2))) refuse('fonts');
  const bytes = [...sizes][0] as 1 | 2;
  const map = new Map<number, string>();
  const utf16 = (h: string) => {
    const units = h.match(/.{4}/g)?.map((u) => parseInt(u, 16)) ?? [];
    return String.fromCharCode(...units);
  };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const m of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g))
      map.set(parseInt(m[1]!, 16), utf16(m[2]!));
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const m of block[1]!.matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g,
    )) {
      const lo = parseInt(m[1]!, 16);
      const hi = parseInt(m[2]!, 16);
      if (hi - lo > 0xffff) refuse('fonts');
      if (m[3]!.startsWith('[')) {
        [...m[3]!.matchAll(/<([0-9a-fA-F]*)>/g)].forEach((d, k) => map.set(lo + k, utf16(d[1]!)));
      } else {
        const base = m[3]!.slice(1, -1);
        const head = base.slice(0, -4);
        const last = parseInt(base.slice(-4), 16);
        for (let c = lo; c <= hi; c++)
          map.set(c, utf16(head + (last + c - lo).toString(16).padStart(4, '0')));
      }
    }
  return { bytes, map };
}

export interface FontInfo {
  bytes: 1 | 2;
  /** Text of a code; null when it cannot be known (the copy is then refused if it is shown). */
  text(code: number): string | null;
  /** Advance in glyph space (1/1000 of the font size). */
  width(code: number): number;
}
const STANDARD14 = /^(Courier|Helvetica|Times|Symbol|ZapfDingbats)/;

export function fontInfo(ctx: PDFContext, dict: PDFDict): FontInfo {
  const name = (k: string) => {
    const v = dict.lookup(PDFName.of(k));
    return v instanceof PDFName ? v.decodeText() : undefined;
  };
  const subtype = name('Subtype');
  const toUnicode = dict.get(PDFName.of('ToUnicode'));
  const cmap = toUnicode ? parseCMap(streamText(ctx, toUnicode)) : undefined;
  if (subtype === 'Type0') {
    if (name('Encoding') !== 'Identity-H' || !cmap || cmap.bytes !== 2) refuse('fonts');
    const descendant = dict.lookup(PDFName.of('DescendantFonts'), PDFArray).lookup(0, PDFDict);
    const dw = descendant.lookup(PDFName.of('DW'));
    const fallback = dw instanceof PDFNumber ? dw.asNumber() : 1000;
    const widths = new Map<number, number>();
    const w = descendant.lookup(PDFName.of('W'));
    if (w instanceof PDFArray) {
      const items = w.asArray().map((x) => ctx.lookup(x) ?? x);
      for (let k = 0; k < items.length;) {
        const first = (items[k] as PDFNumber).asNumber();
        const next = items[k + 1];
        if (next instanceof PDFArray) {
          next
            .asArray()
            .forEach((x, j) => widths.set(first + j, (ctx.lookup(x) as PDFNumber).asNumber()));
          k += 2;
        } else {
          const last = (next as PDFNumber).asNumber();
          const width = (items[k + 2] as PDFNumber).asNumber();
          if (last - first > 0xffff) refuse('fonts');
          for (let c = first; c <= last; c++) widths.set(c, width);
          k += 3;
        }
      }
    }
    return {
      bytes: 2,
      text: (c) => cmap!.map.get(c) ?? null,
      width: (c) => widths.get(c) ?? fallback,
    };
  }
  if (subtype !== 'Type1' && subtype !== 'TrueType' && subtype !== 'MMType1')
    return refuse('fonts');
  if (cmap && cmap.bytes !== 1) refuse('fonts');
  const base = name('BaseFont')?.replace(/^[A-Z]{6}\+/, '') ?? '';
  const encoding = dict.lookup(PDFName.of('Encoding'));
  const differences = new Map<number, string>();
  let baseEncoding = encoding instanceof PDFName ? encoding.decodeText() : undefined;
  if (encoding instanceof PDFDict) {
    const be = encoding.lookup(PDFName.of('BaseEncoding'));
    if (be instanceof PDFName) baseEncoding = be.decodeText();
    const diff = encoding.lookup(PDFName.of('Differences'));
    let code = 0;
    if (diff instanceof PDFArray)
      for (const x of diff.asArray().map((o) => ctx.lookup(o) ?? o)) {
        if (x instanceof PDFNumber) code = x.asNumber();
        else if (x instanceof PDFName) differences.set(code++, x.decodeText());
      }
  }
  const standard14 = STANDARD14.test(base) && !dict.has(PDFName.of('FontDescriptor'));
  if (/^(Symbol|ZapfDingbats)/.test(base) && !cmap) refuse('fonts');
  const decode = (code: number): string | null => {
    if (cmap?.map.has(code)) return cmap.map.get(code)!;
    const glyph = differences.get(code);
    if (glyph !== undefined) return glyphUnicode(glyph);
    if (baseEncoding === 'WinAnsiEncoding') return fromBytes(cp1252, code);
    if (baseEncoding === 'MacRomanEncoding') return fromBytes(mac, code);
    if (baseEncoding === 'StandardEncoding' || (!baseEncoding && standard14)) return standard(code);
    return null; // a symbolic font's built-in encoding: unknown
  };
  const first = dict.lookup(PDFName.of('FirstChar'));
  const widths = dict.lookup(PDFName.of('Widths'));
  const descriptor = dict.lookup(PDFName.of('FontDescriptor'));
  const missing =
    descriptor instanceof PDFDict &&
    descriptor.lookup(PDFName.of('MissingWidth')) instanceof PDFNumber
      ? (descriptor.lookup(PDFName.of('MissingWidth')) as PDFNumber).asNumber()
      : 0;
  const metrics = standard14
    ? Font.load(base.split(',')[0] as Parameters<typeof Font.load>[0])
    : undefined;
  return {
    bytes: 1,
    text: decode,
    width: (code) => {
      if (first instanceof PDFNumber && widths instanceof PDFArray) {
        const k = code - first.asNumber();
        if (k >= 0 && k < widths.size()) return (widths.lookup(k) as PDFNumber).asNumber();
      }
      if (metrics) {
        const t = decode(code);
        const cp = t?.codePointAt(0);
        const glyph =
          cp !== undefined && Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)
            ? Encodings.WinAnsi.encodeUnicodeCodePoint(cp).name
            : undefined;
        const w = glyph ? metrics.getWidthOfGlyph(glyph) : undefined;
        if (typeof w === 'number') return w;
        return refuse('fonts');
      }
      return missing;
    },
  };
}

// ------------------------------------------------------------ text state

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
const apply = (m: M, x: number, y: number): [number, number] => [
  x * m[0] + y * m[2] + m[4],
  x * m[1] + y * m[3] + m[5],
];
const I: M = [1, 0, 0, 1, 0, 0];

export interface Glyph {
  op: number; // index into ops
  item: number; // operand: index in the TJ array, or -1 for Tj/'/"
  index: number; // code index within that string
  bytes: number[];
  text: string;
  /** Advance to skip when the glyph is removed, as a TJ number (thousandths of text space). */
  skip: number;
  /** The glyph's box on the page (4 corners, page space). */
  quad: [number, number][];
}
interface State {
  ctm: M;
  font?: FontInfo;
  size: number;
  tc: number;
  tw: number;
  th: number;
  tl: number;
  rise: number;
}

/**
 * Walk a content stream: every shown glyph with its position, plus one logical text (and its
 * glyph mapping) with spaces and line breaks inferred from positions, like a text extractor.
 */
export function readText(
  ops: Op[],
  font: (name: string) => FontInfo,
  hasText: (xobject: string) => boolean,
): { glyphs: Glyph[]; view: View } {
  const glyphs: Glyph[] = [];
  const view = emptyView();
  const stack: State[] = [];
  let s: State = { ctm: I, size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 };
  let tm: M = I;
  let tlm: M = I;
  let last: { x: number; y: number; size: number } | undefined;
  const nums = (args: Operand[]) => args.map((a) => (a.t === 'num' ? a.v : NaN));
  const show = (opIndex: number, item: number, str: number[]) => {
    const f = s.font ?? refuse('unsupported');
    for (let k = 0; k + f.bytes <= str.length; k += f.bytes) {
      const bytes = str.slice(k, k + f.bytes);
      const code = f.bytes === 2 ? (bytes[0]! << 8) | bytes[1]! : bytes[0]!;
      const text = f.text(code);
      if (text === null) refuse('fonts');
      const w0 = f.width(code) / 1000;
      const space = f.bytes === 1 && code === 32 ? s.tw : 0;
      const advance = (w0 * s.size + s.tc + space) * s.th;
      const m = mul(tm, s.ctm);
      const ascent = s.rise + 0.9 * s.size;
      const descent = s.rise - 0.25 * s.size;
      const width = w0 * s.size * s.th;
      const quad = [
        apply(m, 0, descent),
        apply(m, width, descent),
        apply(m, width, ascent),
        apply(m, 0, ascent),
      ];
      const [x, y] = apply(m, 0, s.rise);
      const size = Math.hypot(m[2], m[3]) * s.size || s.size;
      if (last) {
        if (Math.abs(y - last.y) > 0.5 * Math.max(size, last.size)) push(view, '\n');
        else if (x - last.x > 0.15 * size) push(view, ' ');
      }
      glyphs.push({
        op: opIndex,
        item,
        index: k / f.bytes,
        bytes,
        text: text!,
        skip: s.size * s.th ? -(advance / (s.size * s.th)) * 1000 : 0,
        quad,
      });
      push(view, text!, glyphs.length - 1);
      tm = mul([1, 0, 0, 1, advance, 0], tm);
      const [ex, ey] = apply(mul(tm, s.ctm), 0, s.rise);
      last = { x: ex, y: ey, size };
    }
  };
  const newline = () => {
    tlm = mul([1, 0, 0, 1, 0, -s.tl], tlm);
    tm = tlm;
  };
  ops.forEach((o, n) => {
    const a = nums(o.args);
    switch (o.op) {
      case 'q':
        stack.push({ ...s });
        break;
      case 'Q':
        s = stack.pop() ?? s;
        break;
      case 'cm':
        s.ctm = mul(a as M, s.ctm);
        break;
      case 'BT':
        tm = tlm = I;
        break;
      case 'Tf': {
        const name = o.args[0]?.t === 'name' ? o.args[0].v : refuse('unsupported');
        s.font = font(name!);
        s.size = a[1]!;
        break;
      }
      case 'Tc':
        s.tc = a[0]!;
        break;
      case 'Tw':
        s.tw = a[0]!;
        break;
      case 'Tz':
        s.th = a[0]! / 100;
        break;
      case 'TL':
        s.tl = a[0]!;
        break;
      case 'Ts':
        s.rise = a[0]!;
        break;
      case 'Td':
        tlm = mul([1, 0, 0, 1, a[0]!, a[1]!], tlm);
        tm = tlm;
        break;
      case 'TD':
        s.tl = -a[1]!;
        tlm = mul([1, 0, 0, 1, a[0]!, a[1]!], tlm);
        tm = tlm;
        break;
      case 'Tm':
        tm = tlm = a as M;
        break;
      case 'T*':
        newline();
        break;
      case 'Tj':
        if (o.args[0]?.t === 'str') show(n, -1, o.args[0].v);
        break;
      case "'":
        newline();
        if (o.args[0]?.t === 'str') show(n, -1, o.args[0].v);
        break;
      case '"':
        s.tw = a[0]!;
        s.tc = a[1]!;
        newline();
        if (o.args[2]?.t === 'str') show(n, -1, o.args[2].v);
        break;
      case 'TJ':
        if (o.args[0]?.t === 'arr')
          o.args[0].v.forEach((x, k) => {
            if (x.t === 'str') show(n, k, x.v);
            else if (x.t === 'num') tm = mul([1, 0, 0, 1, (-x.v / 1000) * s.size * s.th, 0], tm);
          });
        break;
      case 'Do':
        if (o.args[0]?.t === 'name' && hasText(o.args[0].v)) refuse('unsupported');
        break;
    }
  });
  return { glyphs, view };
}

/** True when a content stream shows text. */
export const showsText = (src: string) => /(^|[\s\])>])(Tj|TJ|'|")(?=[\s[<(/]|$)/m.test(src);

/** Every string reachable from an object (dicts, arrays, stream dictionaries), decoded. */
export function strings(
  ctx: PDFContext,
  root: PDFObject,
  out: string[] = [],
  seen = new Set<PDFObject>(),
): string[] {
  const o = root instanceof PDFRef ? ctx.lookup(root) : root;
  if (!o || seen.has(o)) return out;
  seen.add(o);
  if (o instanceof PDFString || o instanceof PDFHexString) out.push(o.decodeText());
  else if (o instanceof PDFArray) o.asArray().forEach((x) => strings(ctx, x, out, seen));
  else if (o instanceof PDFDict) for (const [, v] of o.entries()) strings(ctx, v, out, seen);
  else if (o instanceof PDFStream) strings(ctx, o.dict, out, seen);
  return out;
}
