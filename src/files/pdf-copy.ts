import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  PDFHexString,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { CopyError, needles, refuse, type Built, type CopyChange } from './copy';
import { hasRevisions } from './pdf';
import {
  fontInfo,
  parseContent,
  readText,
  serialize,
  showsText,
  streamText,
  type FontInfo,
  type Glyph,
  type Op,
  type Operand,
} from './pdf-text';
import { absent, editsFor, scan, type View } from './textmap';

/**
 * Layout-preserving PDF redaction for a defined subset (see pdf-text.ts for the fonts). Values are
 * removed from the page content itself, glyph by glyph, not covered: each removed glyph becomes an
 * equal text-space advance (so the rest of the line keeps its position) and a black box is painted
 * where it was. Annotations, form fields, bookmarks and tags holding a value are removed; the XMP
 * packet and the Author entry always are. Unreachable objects (earlier revisions included) are
 * dropped and the file is rewritten in full, never as an incremental update.
 */

const N = (k: string) => PDFName.of(k);
const T = (o: PDFObject | undefined) =>
  o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '';

type Doc = Awaited<ReturnType<typeof PDFDocument.load>>;
type Ctx = Doc['context'];
interface PageText {
  ops: Op[];
  src: string;
  glyphs: Glyph[];
  view: View;
  page: Doc['getPages'] extends () => (infer P)[] ? P : never;
}

const pageFonts = (ctx: Ctx, resources: PDFDict | undefined) => {
  const cache = new Map<string, FontInfo>();
  const fonts = resources?.lookup(N('Font'));
  return (name: string) => {
    if (!cache.has(name)) {
      const dict = fonts instanceof PDFDict ? fonts.lookup(N(name)) : undefined;
      if (!(dict instanceof PDFDict)) return refuse('fonts');
      cache.set(name, fontInfo(ctx, dict));
    }
    return cache.get(name)!;
  };
};
const formsWithText = (ctx: Ctx, resources: PDFDict | undefined) => (name: string) => {
  const xobjects = resources?.lookup(N('XObject'));
  const x = xobjects instanceof PDFDict ? xobjects.lookup(N(name)) : undefined;
  if (!(x instanceof PDFStream)) return false;
  const subtype = x.dict.lookup(N('Subtype'));
  if (subtype instanceof PDFName && subtype.decodeText() === 'Image') return refuse('images');
  return showsText(streamText(ctx, x));
};

function readPages(doc: Doc): PageText[] {
  return doc.getPages().map((page) => {
    const ctx = doc.context;
    const contents = page.node.Contents();
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((x) => ctx.lookup(x))
        : contents
          ? [contents]
          : [];
    const src = streams.map((s) => streamText(ctx, s as PDFObject)).join('\n');
    const ops = parseContent(src);
    const resources = page.node.Resources();
    const { glyphs, view } = readText(
      ops,
      pageFonts(ctx, resources),
      formsWithText(ctx, resources),
    );
    return { ops, src, glyphs, view, page };
  });
}

/** Rewrite the operators that show removed glyphs; returns the new content and the boxes. */
function redactPage(p: PageText, removed: Set<number>): { content: string; boxes: string[] } {
  const byOp = new Map<number, Glyph[]>();
  p.glyphs.forEach((g, i) => {
    if (removed.has(i)) byOp.set(g.op, [...(byOp.get(g.op) ?? []), g]);
  });
  const boxes: string[] = [];
  let out = '';
  let cursor = 0;
  p.ops.forEach((o, n) => {
    const gone = byOp.get(n);
    if (!gone) return;
    const strings = (item: number, str: number[], perGlyph: number) => {
      const parts: Operand[] = [];
      let kept: number[] = [];
      for (let k = 0; k * perGlyph < str.length; k++) {
        const g = gone.find((x) => x.item === item && x.index === k);
        if (!g) {
          kept.push(...str.slice(k * perGlyph, (k + 1) * perGlyph));
          continue;
        }
        if (kept.length) parts.push({ t: 'str', v: kept });
        kept = [];
        const prev = parts.at(-1);
        if (prev?.t === 'num') prev.v += g.skip;
        else parts.push({ t: 'num', v: g.skip });
      }
      if (kept.length) parts.push({ t: 'str', v: kept });
      return parts;
    };
    const per = gone[0]!.bytes.length;
    let array: Operand[];
    let prefix = '';
    if (o.op === 'TJ') {
      const items = (o.args[0] as { v: Operand[] }).v;
      array = items.flatMap((x, k) => (x.t === 'str' ? strings(k, x.v, per) : [x]));
    } else {
      const str = (o.op === '"' ? o.args[2] : o.args[0]) as { v: number[] };
      array = strings(-1, str.v, per);
      if (o.op === "'") prefix = 'T* ';
      if (o.op === '"') prefix = `${serialize(o.args[0]!)} Tw ${serialize(o.args[1]!)} Tc T* `;
    }
    out += p.src.slice(cursor, o.start) + `${prefix}${serialize({ t: 'arr', v: array })} TJ`;
    cursor = o.end;
  });
  // One box per run of consecutive removed glyphs on one baseline (across operators and items).
  let run: Glyph[] = [];
  const flush = () => {
    if (!run.length) return;
    const [a, , , d] = run[0]!.quad;
    const [, b, c] = run.at(-1)!.quad;
    const pts = [a!, b!, c!, d!].map(([x, y]) => `${x.toFixed(3)} ${y.toFixed(3)}`);
    boxes.push(`${pts[0]} m ${pts[1]} l ${pts[2]} l ${pts[3]} l h f`);
    run = [];
  };
  [...removed]
    .sort((x, y) => x - y)
    .forEach((i, k, all) => {
      const g = p.glyphs[i]!;
      const prev = run.at(-1);
      const sameLine =
        prev &&
        Math.abs(prev.quad[0]![1] - g.quad[0]![1]) < 0.5 &&
        g.quad[0]![0] >= prev.quad[0]![0];
      if (!prev || all[k - 1] !== i - 1 || !sameLine) flush();
      run.push(g);
    });
  flush();
  return { content: out + p.src.slice(cursor), boxes };
}

/** Keys of annotations and fields that hold user-visible or user-supplied text. */
const TEXT_KEYS = ['Contents', 'T', 'TU', 'TM', 'RC', 'Subj', 'NM', 'V', 'DV', 'CA'];
function ownStrings(ctx: Ctx, dict: PDFDict): string[] {
  const out: string[] = [];
  for (const k of TEXT_KEYS) {
    const v = dict.lookup(N(k));
    if (v instanceof PDFArray) v.asArray().forEach((x) => out.push(T(ctx.lookup(x) ?? x)));
    else out.push(T(v));
  }
  const action = dict.lookup(N('A'));
  if (action instanceof PDFDict) out.push(T(action.lookup(N('URI'))), T(action.lookup(N('F'))));
  return out.filter(Boolean);
}

/** Objects reachable from the trailer; everything else is deleted before saving. */
function collectGarbage(ctx: Ctx) {
  const seen = new Set<string>();
  const visit = (o: PDFObject | undefined) => {
    if (!o) return;
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) return;
      seen.add(o.tag);
      visit(ctx.lookup(o));
    } else if (o instanceof PDFDict) for (const [, v] of o.entries()) visit(v);
    else if (o instanceof PDFArray) o.asArray().forEach(visit);
    else if (o instanceof PDFStream) visit(o.dict);
  };
  visit(ctx.trailerInfo.Root);
  visit(ctx.trailerInfo.Info);
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.tag)) ctx.delete(ref);
}

async function load(bytes: Uint8Array) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  } catch (e) {
    return refuse(e instanceof EncryptedPDFError ? 'encrypted' : 'unsupported');
  }
}

export async function sanitizePdf(
  bytes: Uint8Array,
  terms: readonly string[],
  known: readonly string[] = [],
): Promise<Built> {
  const doc = await load(bytes);
  const ctx = doc.context;
  const catalog = doc.catalog;
  const values = new Set(known);
  const changes = new Set<CopyChange>();
  const findings = (s: string) => scan(s, terms);
  const holds = (texts: string[]) => {
    let any = false;
    for (const t of texts)
      for (const f of findings(t)) {
        values.add(t.slice(f.start, f.end));
        any = true;
      }
    return any;
  };
  // Content that runs or carries other files is out of scope.
  const names = catalog.lookup(N('Names'));
  if (names instanceof PDFDict && (names.has(N('EmbeddedFiles')) || names.has(N('JavaScript'))))
    refuse('embedded');
  if (catalog.has(N('OpenAction')) || catalog.has(N('AA'))) {
    const action = catalog.lookup(N('OpenAction'));
    if (!(action instanceof PDFArray)) refuse('embedded'); // a destination array is harmless
  }
  const form = catalog.lookup(N('AcroForm'));
  if (form instanceof PDFDict && form.has(N('XFA'))) refuse('embedded');

  // Page text: one view per page over every shown glyph.
  const pages = readPages(doc);
  const glyphPage: number[] = [];
  const views: View[] = pages.map((p, k) => {
    const offset = glyphPage.length;
    p.glyphs.forEach(() => glyphPage.push(k));
    return { ...p.view, node: p.view.node.map((n) => (n < 0 ? n : n + offset)) };
  });
  const edits = editsFor(views, terms, values);
  const removed = pages.map(() => new Set<number>());
  let offset = 0;
  const offsets = pages.map((p) => ((offset += p.glyphs.length), offset - p.glyphs.length));
  for (const n of edits.keys()) removed[glyphPage[n]!]!.add(n - offsets[glyphPage[n]!]!);
  pages.forEach((p, k) => {
    if (!removed[k]!.size) return;
    const { content, boxes } = redactPage(p, removed[k]!);
    const body = `q\n${content}\nQ\nq 0 0 0 rg\n${boxes.join('\n')}\nQ\n`;
    const stream = ctx.flateStream(Uint8Array.from(body, (c) => c.charCodeAt(0)));
    p.page.node.set(N('Contents'), ctx.register(stream));
    changes.add('values_blacked_out');
  });

  // Annotations and form fields holding a value are removed (with their popups and fields).
  const removedAnnots = new Set<string>();
  const removedFields = new Set<string>();
  for (const p of pages) {
    const annots = p.page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const ref = annots.get(i);
      const a = annots.lookup(i, PDFDict);
      const parent = a.lookup(N('Parent'));
      const texts = [
        ...ownStrings(ctx, a),
        ...(parent instanceof PDFDict ? ownStrings(ctx, parent) : []),
      ];
      if (!holds(texts)) continue;
      annots.remove(i);
      if (ref instanceof PDFRef) removedAnnots.add(ref.tag);
      const field = a.get(N('Parent')) ?? ref;
      if (field instanceof PDFRef) removedFields.add(field.tag);
      changes.add('annotations_removed');
    }
    for (let i = annots.size() - 1; i >= 0; i--) {
      const owner = annots.lookup(i, PDFDict).get(N('Parent'));
      const ref = annots.get(i);
      if (owner instanceof PDFRef && removedAnnots.has(owner.tag)) {
        annots.remove(i); // popups of removed annotations
        if (ref instanceof PDFRef) removedAnnots.add(ref.tag);
      }
    }
  }
  if (form instanceof PDFDict) {
    const fields = form.lookup(N('Fields'));
    if (fields instanceof PDFArray)
      for (let i = fields.size() - 1; i >= 0; i--) {
        const ref = fields.get(i);
        const f = fields.lookup(i, PDFDict);
        if ((ref instanceof PDFRef && removedFields.has(ref.tag)) || holds(ownStrings(ctx, f))) {
          fields.remove(i);
          changes.add('annotations_removed');
        }
      }
  }

  // Metadata: the XMP packet and personal Info entries always go; other entries if they hold one.
  if (catalog.has(N('Metadata'))) {
    catalog.delete(N('Metadata'));
    changes.add('metadata_removed');
  }
  for (const p of pages) {
    p.page.node.delete(N('Metadata'));
    p.page.node.delete(N('PieceInfo'));
  }
  catalog.delete(N('PieceInfo'));
  const info = ctx.lookup(ctx.trailerInfo.Info);
  if (info instanceof PDFDict)
    for (const [k, v] of info.entries()) {
      if (['/Author', '/Creator'].includes(k.toString()) || holds([T(v)])) {
        info.delete(k);
        changes.add('metadata_removed');
      }
    }
  // Bookmarks and accessibility tags holding a value are removed whole.
  const outlines = catalog.lookup(N('Outlines'));
  if (outlines instanceof PDFDict) {
    const titles: string[] = [];
    const walk = (o: PDFObject | undefined, depth: number) => {
      for (let item = o; item instanceof PDFDict && depth < 64;) {
        titles.push(T(item.lookup(N('Title'))));
        walk(item.lookup(N('First')), depth + 1);
        item = item.lookup(N('Next'));
        if (titles.length > 10_000) refuse('unsupported');
      }
    };
    walk(outlines.lookup(N('First')), 0);
    if (holds(titles)) {
      catalog.delete(N('Outlines'));
      changes.add('annotations_removed');
    }
  }
  const tree = catalog.lookup(N('StructTreeRoot'));
  if (tree instanceof PDFDict) {
    const texts: string[] = [];
    const walk = (o: PDFObject | undefined, depth: number) => {
      const x = o instanceof PDFRef ? ctx.lookup(o) : o;
      if (depth > 256 || texts.length > 100_000) return refuse('unsupported');
      if (x instanceof PDFArray) x.asArray().forEach((k) => walk(k, depth + 1));
      else if (x instanceof PDFDict) {
        for (const k of ['Alt', 'ActualText', 'T', 'E']) texts.push(T(x.lookup(N(k))));
        walk(x.get(N('K')), depth + 1);
      }
    };
    walk(tree.get(N('K')), 0);
    if (holds(texts)) {
      catalog.delete(N('StructTreeRoot'));
      catalog.delete(N('MarkInfo'));
      changes.add('annotations_removed');
    }
  }

  // Removed annotations and fields are deleted outright: tagged PDFs also reach them from the
  // structure tree, and a reference to a deleted object reads as null.
  for (const [ref] of ctx.enumerateIndirectObjects())
    if (removedAnnots.has(ref.tag) || removedFields.has(ref.tag)) ctx.delete(ref);
  collectGarbage(ctx);
  // Whatever else still holds a value (page labels, named destinations, unusual keys): no copy.
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFStream ? obj.dict : obj;
    const direct: string[] = [];
    const take = (o: PDFObject) => {
      if (o instanceof PDFString || o instanceof PDFHexString) direct.push(o.decodeText());
      else if (o instanceof PDFArray) o.asArray().forEach(take);
      else if (o instanceof PDFDict) for (const [, v] of o.entries()) take(v);
    };
    take(dict);
    if (direct.some((s) => findings(s).length)) refuse('unverified');
  }
  const out = await doc.save({
    useObjectStreams: false,
    updateFieldAppearances: false,
    addDefaultPage: false,
  });
  await verifyPdf(out, pages.length, values);
  return { bytes: out, changes: [...changes], values: [...values] };
}

/**
 * Independent check of the output: one revision only, the same page count, and none of the
 * replaced values in any page's text (read again from the new content streams), any decoded
 * stream, or any string object. pdf.js re-inspects the same bytes afterwards (nativeCopy).
 */
export async function verifyPdf(bytes: Uint8Array, pageCount: number, values: Iterable<string>) {
  try {
    if (hasRevisions(bytes)) refuse('unverified');
    const doc = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    });
    if (doc.getPageCount() !== pageCount) refuse('unverified');
    const list = needles(values);
    const texts = readPages(doc).map((p) => p.view.text);
    const ctx = doc.context;
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        try {
          texts.push(streamText(ctx, obj));
        } catch {
          refuse('unverified');
        }
      }
      const dict = obj instanceof PDFStream ? obj.dict : obj;
      const take = (o: PDFObject) => {
        if (o instanceof PDFString || o instanceof PDFHexString) texts.push(o.decodeText());
        else if (o instanceof PDFArray) o.asArray().forEach(take);
        else if (o instanceof PDFDict) for (const [, v] of o.entries()) take(v);
      };
      take(dict);
    }
    if (!absent(texts, list)) refuse('unverified');
  } catch (e) {
    if (e instanceof CopyError) throw e;
    refuse('unverified');
  }
}
