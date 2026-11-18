import { placeholder, redact } from '../core/redactor';
import { refuse, CopyError, needles, type Built, type CopyChange } from './copy';
import { PICTURE, PRINTER, THUMBNAIL, xmlEverything, XML_PART } from './ooxml';
import { mainPart, PackageError, readPackage, relsPartOf, writePackage, type Package } from './opc';
import { absent, applyEdit, editsFor, emptyView, push, scan, type View } from './textmap';
import { decodeXml, escapeAttribute, escapeText, tagAttributes, type Token } from './xml';
import { listZip, ZipError } from './zip';

/**
 * Same-format sanitized copies of Word, Excel and PowerPoint files. Every XML part is parsed
 * strictly and rewritten only where a value was found: text nodes are edited in place (a value
 * split across runs is one value), attribute values and other character data are redacted or the
 * element holding them is removed, and parts that cannot be inspected are either removed with
 * every reference to them (thumbnails, printer settings, pictures; chart workbooks in Excel and
 * PowerPoint) or make the copy unavailable. Unchanged parts keep their exact bytes.
 */
export type OfficeFormat = 'docx' | 'xlsx' | 'pptx';
export const MAIN_TYPES: Record<OfficeFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
};

interface Model {
  text: Set<string>;
  para: Set<string>;
  cell: Set<string>;
  tab: Set<string>;
  br: Set<string>;
  mapped: Record<string, string>;
  tracked: boolean;
}
const model = (m: Partial<Record<keyof Model, unknown>>): Model => ({
  text: new Set(),
  para: new Set(),
  cell: new Set(),
  tab: new Set(),
  br: new Set(),
  mapped: {},
  tracked: false,
  ...(m as Partial<Model>),
});
const WORD = model({
  text: new Set(['w:t', 'w:delText', 'w:instrText', 'w:delInstrText', 'a:t', 'm:t']),
  para: new Set(['w:p', 'a:p']),
  cell: new Set(['w:tc', 'a:tc']),
  tab: new Set(['w:tab']),
  br: new Set(['w:br', 'w:cr', 'w:fldChar', 'a:br']),
  mapped: { 'w:noBreakHyphen': '-' },
  tracked: true,
});
const DRAWING = model({
  text: new Set(['a:t']),
  para: new Set(['a:p']),
  cell: new Set(['a:tc']),
  br: new Set(['a:br']),
});
const STRINGS = model({ text: new Set(['t']), para: new Set(['si', 'comment']) });
const THREADED = model({ text: new Set(['text']), para: new Set(['threadedComment']) });
// Worksheets are read by the sheet builder; these are its text-bearing elements.
const SHEET = model({ text: new Set(['t', 'v', 'f']) });

const modelOf = (format: OfficeFormat, part: string): Model | null => {
  if (format === 'docx') return /^word\/.*\.xml$/.test(part) ? WORD : null;
  if (format === 'pptx') return /^ppt\/.*\.xml$/.test(part) ? DRAWING : null;
  if (/^xl\/worksheets\/[^/]+\.xml$/.test(part)) return SHEET;
  if (part === 'xl/sharedStrings.xml' || /^xl\/comments\d*\.xml$/.test(part)) return STRINGS;
  if (/^xl\/threadedComments\//.test(part)) return THREADED;
  if (/^xl\/(drawings|charts)\/[^/]+\.xml$/.test(part)) return DRAWING;
  return null;
};

const DELETED = new Set(['w:del', 'w:moveFrom']);
const INSERTED = new Set(['w:ins', 'w:moveTo']);
const PRESERVE = new Set(['w:t', 'w:delText', 'w:instrText', 'w:delInstrText', 't']);
/** Personal document properties removed from every copy, whatever they contain. */
export const REMOVED_PROPERTIES: Record<string, ReadonlySet<string>> = {
  'docProps/core.xml': new Set(['dc:creator', 'cp:lastModifiedBy']),
  'docProps/app.xml': new Set(['Company', 'Manager']),
};
/** Names of people (comments, revisions, people lists) become neutral values. */
export const ANONYMIZED: Record<string, string> = {
  '*@w:author': 'Author',
  '*@w15:author': 'Author',
  '*@w:initials': 'A',
  'p:cmAuthor@name': 'Author',
  'p:cmAuthor@initials': 'A',
  'p188:author@name': 'Author',
  'p188:author@initials': 'A',
  'person@displayName': 'Author',
};
// Character data of these elements is a person's name (Excel comment authors).
const ANONYMIZED_TEXT: Record<string, string> = { author: 'Author' };
// Elements removed whole when their character data holds a value: typed or formula content that a
// placeholder would make invalid (custom properties, defined names, validations, chart caches).
const DROP_ON_FINDING = new Set([
  'property',
  'definedName',
  'dataValidation',
  'cfRule',
  'c:strCache',
  'c:numCache',
]);
// Attributes that tie the package together. A finding in one cannot be rewritten without
// breaking references, so the copy is refused instead (a relationship's internal Target too).
const STRUCTURAL =
  /^(xmlns(:.*)?|mc:Ignorable|mc:ProcessContent|mc:MustUnderstand|Id|Type|PartName|ContentType|Extension|r:id|r:embed|r:link|r:pict|r|ref|sqref|si|s|t)$/;
const EXTERNAL_DATA =
  /^xl\/(externalLinks|pivotCache|pivotTables|queryTables|model|connections\.xml)/i;

interface Part {
  name: string;
  tokens: Token[];
  out: string[];
  /** Index of the enclosing start tag of each token (-1 at the root). */
  parent: number[];
  /** Index of the matching end tag of each start tag. */
  end: number[];
  drops: [number, number][];
  changed: boolean;
}
type NodeKind = 'text' | 'element' | 'value' | 'formula';
interface TextNode {
  part: Part;
  token: number;
  open: number;
  text: string;
  kind: NodeKind;
  cell?: number;
}
interface Ctx {
  format: OfficeFormat;
  terms: readonly string[];
  pkg: Package;
  parts: Map<string, Part>;
  nodes: TextNode[];
  views: View[];
  values: Set<string>;
  changes: Set<CopyChange>;
  dropped: Set<string>;
}

function partOf(name: string, tokens: Token[]): Part {
  const parent: number[] = [];
  const end: number[] = [];
  const stack: number[] = [];
  tokens.forEach((t, i) => {
    parent[i] = stack.at(-1) ?? -1;
    if (t.kind === 'open') stack.push(i);
    else if (t.kind === 'close') end[stack.pop()!] = i;
    if (t.kind === 'empty') end[i] = i;
  });
  return { name, tokens, out: tokens.map((t) => t.raw), parent, end, drops: [], changed: false };
}
const set = (p: Part, i: number, raw: string) => {
  if (p.out[i] !== raw) {
    p.out[i] = raw;
    p.changed = true;
  }
};
const drop = (p: Part, i: number) => {
  p.drops.push([i, p.end[i] ?? i]);
  p.changed = true;
};
const ancestors = function* (p: Part, i: number) {
  for (let a = p.parent[i]!; a >= 0; a = p.parent[a]!) yield a;
};
const attrsOf = (raw: string) => Object.fromEntries(tagAttributes(raw));

/** Attributes, other character data, comments and markup checks of one part. */
function sweep(ctx: Ctx, p: Part, m: Model | null) {
  const removed = REMOVED_PROPERTIES[p.name];
  const record = (text: string, findings: { start: number; end: number }[]) =>
    findings.forEach((f) => ctx.values.add(text.slice(f.start, f.end)));
  p.tokens.forEach((t, i) => {
    const parentName = p.parent[i]! >= 0 ? p.tokens[p.parent[i]!]!.name : '';
    switch (t.kind) {
      case 'decl':
        return refuse('unsupported');
      case 'cdata':
        if (m?.text.has(parentName) || scan(t.raw.slice(9, -3), ctx.terms).length)
          refuse('unsupported');
        return;
      case 'pi':
        if (scan(t.raw, ctx.terms).length) refuse('unsupported');
        return;
      case 'comment':
        if (m?.text.has(parentName)) refuse('unsupported');
        if (scan(t.raw.slice(4, -3), ctx.terms).length) set(p, i, ''); // no meaning: dropped
        return;
      case 'chars': {
        if (m?.text.has(parentName)) return; // document text: handled by the views
        if (Object.hasOwn(ANONYMIZED_TEXT, parentName) && t.raw.trim()) {
          set(p, i, ANONYMIZED_TEXT[parentName]!);
          ctx.changes.add('authors_anonymized');
          return;
        }
        const text = decodeXml(t.raw);
        const findings = scan(text, ctx.terms);
        if (!findings.length) return;
        record(text, findings);
        const holder = [...ancestors(p, i)].find((a) => DROP_ON_FINDING.has(p.tokens[a]!.name));
        if (holder !== undefined) {
          drop(p, holder);
          ctx.changes.add(
            /^c:/.test(p.tokens[holder]!.name) ? 'chart_data_removed' : 'names_removed',
          );
        } else set(p, i, escapeText(redact(text, findings)));
        return;
      }
      case 'open':
      case 'empty': {
        if (t.name === 'w:binData') refuse('images'); // inline (VML) picture data
        if (removed?.has(t.name)) {
          drop(p, i);
          ctx.changes.add('metadata_removed');
        }
        // Excel records the folder the file was saved in (it names the Windows user).
        if (t.name === 'x15ac:absPath') {
          const holder = [...ancestors(p, i)].find(
            (a) => p.tokens[a]!.name === 'mc:AlternateContent',
          );
          drop(p, holder ?? i);
          ctx.changes.add('metadata_removed');
        }
        rewriteAttributes(ctx, p, i);
        return;
      }
    }
  });
}

const ATTRIBUTE = /(\s)([^\s=]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)')/g;
function rewriteAttributes(ctx: Ctx, p: Part, i: number) {
  const t = p.tokens[i]!;
  // A defined name holding a value cannot be renamed validly ([ ] are not allowed): removed.
  if (t.name === 'definedName' && scan(attrsOf(t.raw).name ?? '', ctx.terms).length) {
    scan(attrsOf(t.raw).name!, ctx.terms).forEach((f) =>
      ctx.values.add(attrsOf(t.raw).name!.slice(f.start, f.end)),
    );
    drop(p, i);
    ctx.changes.add('names_removed');
    return;
  }
  const external = /\bTargetMode\s*=\s*["']External["']/.test(t.raw);
  let renamed = false;
  const next = p.out[i]!.replace(
    ATTRIBUTE,
    (all, space: string, name: string, eq: string, dq?: string, sq?: string) => {
      // Legacy zipped copy of a drawing: optional, regenerated by Office, never kept.
      if (name === 'o:gfxdata') return '';
      const quote = dq !== undefined ? '"' : "'";
      const value = decodeXml(dq ?? sq ?? '');
      const findings = scan(value, ctx.terms);
      findings.forEach((f) => ctx.values.add(value.slice(f.start, f.end)));
      const anonymous = ANONYMIZED[`${t.name}@${name}`] ?? ANONYMIZED[`*@${name}`];
      let v = anonymous !== undefined && value ? anonymous : value;
      if (v !== value) ctx.changes.add('authors_anonymized');
      if (findings.length && v === value) {
        if (STRUCTURAL.test(name) || (name === 'Target' && !external)) refuse('unsupported');
        if (t.name === 'sheet' && name === 'name') {
          // Excel forbids [ ] in sheet names: the sheet gets a neutral name instead.
          v = `Sheet ${attrsOf(t.raw).sheetId ?? i}`;
          renamed = true;
        } else v = redact(value, findings);
        // Link targets are URIs: the placeholder's brackets are percent-encoded.
        if (name === 'Target') v = v.replace(/\[/g, '%5B').replace(/\]/g, '%5D');
      }
      return v === value ? all : `${space}${name}${eq}${quote}${escapeAttribute(v, quote)}${quote}`;
    },
  );
  if (renamed) ctx.changes.add('sheets_renamed');
  set(p, i, next);
}

/** Text nodes of a part (generic text model) into the context's views. */
function textViews(ctx: Ctx, p: Part, m: Model): View[] {
  const views = [emptyView(), emptyView()]; // [final, before tracked changes]
  let deleted = 0;
  let inserted = 0;
  let tracked = false;
  const boundary = (s: string) => views.forEach((v) => push(v, s));
  const add = (node: Omit<TextNode, 'part'>) => {
    ctx.nodes.push({ part: p, ...node });
    if (!deleted) push(views[0]!, node.text, ctx.nodes.length - 1);
    if (!inserted) push(views[1]!, node.text, ctx.nodes.length - 1);
  };
  p.tokens.forEach((t, i) => {
    const parent = p.parent[i]!;
    if (t.kind === 'chars' && parent >= 0 && m.text.has(p.tokens[parent]!.name))
      add({ token: i, open: parent, text: decodeXml(t.raw), kind: 'text' });
    else if (t.kind === 'empty') {
      if (m.tab.has(t.name)) boundary('\t');
      else if (m.br.has(t.name)) boundary('\n');
      else if (Object.hasOwn(m.mapped, t.name))
        add({ token: i, open: -1, text: m.mapped[t.name]!, kind: 'element' });
    } else if (t.kind === 'open' && m.tracked) {
      if (DELETED.has(t.name)) {
        deleted++;
        tracked = true;
      }
      if (INSERTED.has(t.name)) {
        inserted++;
        tracked = true;
      }
    } else if (t.kind === 'close') {
      if (DELETED.has(t.name)) deleted--;
      if (INSERTED.has(t.name)) inserted--;
      if (m.para.has(t.name)) boundary('\n');
      else if (m.cell.has(t.name)) boundary('\t');
    }
  });
  return tracked ? views : [views[0]!];
}

interface FormulaCell {
  part: Part;
  open: number;
  values: number[]; // start tags of <v>
}
/**
 * Excel: one view per sheet in the inspector's reading order (row by row, cells tab-separated,
 * shared strings resolved), one with its formulas, and one with all shared strings. A shared
 * string used by several cells is one set of nodes, so it is replaced once for all of them.
 */
function sheetViews(ctx: Ctx, formulas: FormulaCell[]): View[] {
  const views: View[] = [];
  const shared: number[][] = [];
  const sst = ctx.parts.get('xl/sharedStrings.xml');
  if (sst) {
    const view = emptyView();
    let current: number[] | undefined;
    sst.tokens.forEach((t, i) => {
      if (t.kind === 'open' && t.name === 'si') current = [];
      else if (t.kind === 'close' && t.name === 'si') {
        shared.push(current ?? []);
        current = undefined;
        push(view, '\n');
      } else if (t.kind === 'empty' && t.name === 'si') shared.push([]);
      else if (t.kind === 'chars' && current && sst.tokens[sst.parent[i]!]?.name === 't') {
        // Phonetic guides (rPh) repeat text for display only; they are part of the string.
        ctx.nodes.push({
          part: sst,
          token: i,
          open: sst.parent[i]!,
          text: decodeXml(t.raw),
          kind: 'text',
        });
        current.push(ctx.nodes.length - 1);
        push(view, decodeXml(t.raw), ctx.nodes.length - 1);
      }
    });
    views.push(view);
  }
  for (const p of ctx.parts.values()) {
    if (modelOf('xlsx', p.name) !== SHEET) continue;
    const view = emptyView();
    const formulaView = emptyView();
    let cell = -1;
    let type = '';
    let formula: FormulaCell | undefined;
    p.tokens.forEach((t, i) => {
      if ((t.kind === 'open' || t.kind === 'empty') && t.name === 'c') {
        cell = i;
        type = attrsOf(t.raw).t ?? 'n';
        formula = undefined;
      } else if (t.kind === 'open' && t.name === 'f' && cell >= 0) {
        formula = { part: p, open: cell, values: [] };
        formulas.push(formula);
      } else if (t.kind === 'empty' && t.name === 'f' && cell >= 0) {
        formula = { part: p, open: cell, values: [] };
        formulas.push(formula);
      } else if (t.kind === 'open' && t.name === 'v' && cell >= 0) formula?.values.push(i);
      else if (t.kind === 'chars' && cell >= 0) {
        const parent = p.tokens[p.parent[i]!]!.name;
        const text = decodeXml(t.raw);
        if (parent === 'v' && type === 's') {
          const n = Number(text);
          if (!Number.isInteger(n) || !shared[n]) refuse('unsupported');
          for (const id of shared[n]!) push(view, ctx.nodes[id]!.text, id);
        } else if (parent === 'v' && ['n', 'str', 'd'].includes(type)) {
          ctx.nodes.push({ part: p, token: i, open: p.parent[i]!, text, kind: 'value', cell });
          push(view, text, ctx.nodes.length - 1);
        } else if (parent === 't') {
          ctx.nodes.push({ part: p, token: i, open: p.parent[i]!, text, kind: 'text', cell });
          push(view, text, ctx.nodes.length - 1);
        } else if (parent === 'f') {
          ctx.nodes.push({ part: p, token: i, open: p.parent[i]!, text, kind: 'formula', cell });
          push(formulaView, text, ctx.nodes.length - 1);
          push(formulaView, '\n');
        }
      } else if (t.kind === 'close' && t.name === 'c') {
        cell = -1;
        push(view, '\t');
      } else if (t.kind === 'close' && t.name === 'row') push(view, '\n');
    });
    views.push(view, formulaView);
  }
  return views;
}

/** Apply text edits; returns the Excel cells that must be rewritten as text. */
function applyEdits(ctx: Ctx, edits: ReturnType<typeof editsFor>) {
  const cells = new Map<
    string,
    {
      part: Part;
      open: number;
      types: Set<string>;
      text?: string;
      formula: boolean;
      numeric: boolean;
    }
  >();
  for (const [n, e] of edits) {
    const node = ctx.nodes[n]!;
    const p = node.part;
    const text = applyEdit(node.text, e);
    if (node.kind === 'value' || node.kind === 'formula') {
      const key = `${p.name}#${node.cell}`;
      const c = cells.get(key) ?? {
        part: p,
        open: node.cell!,
        types: new Set(),
        formula: false,
        numeric: false,
      };
      e.types.forEach((t) => c.types.add(t));
      if (node.kind === 'formula') c.formula = true;
      else {
        c.text = text;
        c.numeric = (attrsOf(p.tokens[node.cell!]!.raw).t ?? 'n') === 'n';
      }
      cells.set(key, c);
      continue;
    }
    if (node.kind === 'element') {
      set(p, node.token, text ? `<w:t xml:space="preserve">${escapeText(text)}</w:t>` : '');
      continue;
    }
    set(p, node.token, escapeText(text));
    const open = node.open;
    if (PRESERVE.has(p.tokens[open]!.name) && !/\sxml:space\s*=/.test(p.out[open]!))
      set(
        p,
        open,
        p.out[open]!.replace(/^<[^\s/>]+/, (m) => `${m} xml:space="preserve"`),
      );
  }
  // A sensitive number or formula becomes an inline string: placeholder text never goes into a
  // numeric value node, and a formula holding a value is removed rather than rewritten.
  for (const c of cells.values()) {
    const p = c.part;
    const raw = p.tokens[c.open]!.raw;
    const fTag = p.tokens
      .slice(c.open, (p.end[c.open] ?? c.open) + 1)
      .find((t) => t.name === 'f' && t.kind !== 'close');
    if (
      fTag &&
      /\bt\s*=\s*["'](shared|array|dataTable)["']/.test(fTag.raw) &&
      /\bref\s*=/.test(fTag.raw)
    )
      refuse('unsupported'); // other cells depend on this formula definition
    const a = attrsOf(raw);
    const keep = ['r', 's']
      .filter((k) => a[k] !== undefined)
      .map((k) => ` ${k}="${escapeAttribute(a[k]!, '"')}"`)
      .join('');
    const text = c.formula || fTag ? placeholder(c.types) : (c.text ?? placeholder(c.types));
    if (c.formula || fTag) ctx.changes.add('formulas_replaced');
    else if (c.numeric) ctx.changes.add('numbers_to_text');
    for (let k = c.open + 1; k <= (p.end[c.open] ?? c.open); k++) set(p, k, '');
    set(
      p,
      c.open,
      `<c${keep} t="inlineStr"><is><t xml:space="preserve">${escapeText(text)}</t></is></c>`,
    );
  }
  return new Set([...cells.values()].map((c) => `${c.part.name}#${c.open}`));
}

// Namespaces by their usual prefix (transitional and strict URIs; '' = unprefixed SpreadsheetML).
const OOXML_NS: Record<string, string> = {
  'drawingml/main': 'a',
  'drawingml/picture': 'pic',
  'drawingml/spreadsheetDrawing': 'xdr',
  'drawingml/chart': 'c',
  'presentationml/main': 'p',
  'wordprocessingml/main': 'w',
  'spreadsheetml/main': '',
  'officeDocument/relationships': 'r',
};
const OTHER_NS: Record<string, string> = {
  'urn:schemas-microsoft-com:vml': 'v',
  'urn:schemas-microsoft-com:office:office': 'o',
};
const prefixOf = (uri: string) => {
  const m =
    /^http:\/\/(?:schemas\.openxmlformats\.org\/(\w+)\/2006|purl\.oclc\.org\/ooxml\/(\w+))\/(\w+)$/.exec(
      uri,
    );
  return m ? OOXML_NS[`${m[1] ?? m[2]}/${m[3]}`] : OTHER_NS[uri];
};
/**
 * Element and attribute names of a part rewritten with the usual prefix of their namespace, so a
 * default namespace or an unusual prefix is recognized (other namespaces get a "?" prefix). Each
 * attribute is [usual name, value, name as written].
 */
function resolved(p: Part) {
  const names: string[] = [];
  const attrs: [string, string, string][][] = [];
  const scopes: Map<string, string>[] = [new Map()];
  p.tokens.forEach((t, i) => {
    if (t.kind === 'close') scopes.pop();
    if (t.kind !== 'open' && t.kind !== 'empty') return;
    const scope = new Map(scopes.at(-1));
    const list = tagAttributes(t.raw);
    for (const [n, v] of list)
      if (n === 'xmlns' || n.startsWith('xmlns:')) scope.set(n.slice(6), v);
    const usual = (n: string, element: boolean) => {
      const colon = n.indexOf(':');
      if (colon < 0 && !element) return n; // unprefixed attributes have no namespace
      const prefix = prefixOf(scope.get(colon < 0 ? '' : n.slice(0, colon)) ?? '');
      const local = n.slice(colon + 1);
      return prefix === undefined ? `?${n}` : prefix ? `${prefix}:${local}` : local;
    };
    names[i] = usual(t.name, true);
    attrs[i] = list.map(([n, v]) => [usual(n, false), v, n]);
    if (t.kind === 'open') scopes.push(scope);
  });
  return { names, attrs };
}

/** Remove dropped parts' relationships, content-type overrides and the elements using them. */
function unreference(ctx: Ctx) {
  const removedIds = new Map<string, Set<string>>();
  for (const [source, rels] of ctx.pkg.rels)
    for (const r of rels)
      if (r.part && ctx.dropped.has(r.part)) {
        if (!removedIds.has(source)) removedIds.set(source, new Set());
        removedIds.get(source)!.add(r.id);
      }
  for (const [source, ids] of removedIds) {
    if (ctx.dropped.has(source)) continue;
    const rels = ctx.parts.get(relsPartOf(source));
    rels?.tokens.forEach((t, i) => {
      if (t.name === 'Relationship' && ids.has(attrsOf(t.raw).Id ?? '')) drop(rels, i);
    });
    const p = source ? ctx.parts.get(source) : undefined;
    if (!p) continue;
    const { names, attrs } = resolved(p);
    p.tokens.forEach((_t, i) => {
      // A removed id held by an attribute whose namespace could not be resolved would be left
      // dangling (a copy Word may call damaged): no copy rather than a broken one.
      if (
        !p.drops.some(([a, b]) => i >= a && i <= b) &&
        (attrs[i] ?? []).some(([n, v]) => n.startsWith('?') && ids.has(v))
      )
        refuse('unsupported');
      const refs = (attrs[i] ?? []).filter(([n, v]) => /^(r:\w+|o:relid)$/.test(n) && ids.has(v));
      if (!refs.length || p.drops.some(([a, b]) => i >= a && i <= b)) return;
      const up = [...ancestors(p, i)];
      const named = (re: RegExp) => up.find((a) => re.test(names[a]!));
      const name = names[i]!;
      // A blip's extensions (e.g. the SVG version of a picture) go with the blip.
      const blip = name === 'a:blip' || named(/^a:blip$/) !== undefined;
      if (name === 'pageSetup') {
        const raw = refs
          .map(([, , r]) => r)
          .join('|')
          .replace(/\./g, '\\.');
        set(p, i, p.out[i]!.replace(new RegExp(`\\s+(${raw})\\s*=\\s*("[^"]*"|'[^']*')`, 'g'), ''));
      } else if (['c:externalData', 'v:imagedata', 'v:fill'].includes(name)) drop(p, i);
      else if (blip) {
        const pic = named(/^(p|xdr|pic):pic$/);
        const fill = named(/^(a|p):blipFill$/);
        if (pic !== undefined) {
          // The picture's frame goes with it when it holds nothing else: an Excel anchor, or a
          // Word drawing (a picture in a group or canvas leaves the rest of it in place).
          const holder = p.parent[pic]!;
          drop(
            p,
            /^xdr:\w+Anchor$/.test(names[holder] ?? '')
              ? holder
              : names[holder] === 'a:graphicData'
                ? (named(/^w:drawing$/) ?? refuse('unsupported'))
                : pic,
          );
        } else if (fill !== undefined) {
          const inBackground = names[p.parent[fill]!] === 'p:bgPr';
          for (let k = fill; k <= p.end[fill]!; k++) set(p, k, '');
          set(
            p,
            fill,
            inBackground ? '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>' : '<a:noFill/>',
          );
        } else refuse('unsupported');
      } else refuse('unsupported');
    });
  }
  const types = ctx.parts.get('[Content_Types].xml')!;
  types.tokens.forEach((t, i) => {
    if (
      t.name === 'Override' &&
      ctx.dropped.has((attrsOf(t.raw).PartName ?? '').replace(/^\//, ''))
    )
      drop(types, i);
  });
}

/** Excel: cached formula results may hold (or depend on) replaced values; Excel recalculates. */
function recalculate(ctx: Ctx, formulas: FormulaCell[], rewritten: Set<string>) {
  let any = false;
  for (const f of formulas) {
    if (rewritten.has(`${f.part.name}#${f.open}`)) continue;
    any = true;
    for (const v of f.values) drop(f.part, v);
    const raw = f.part.out[f.open]!;
    set(f.part, f.open, raw.replace(/\s+t\s*=\s*["'](str|b|e|n|d)["']/, ''));
  }
  if (!any) return;
  ctx.changes.add('formulas_recalculated');
  const book = ctx.parts.get('xl/workbook.xml')!;
  const calc = book.tokens.findIndex((t) => t.name === 'calcPr' && t.kind !== 'close');
  if (calc >= 0)
    set(
      book,
      calc,
      /\bfullCalcOnLoad\s*=/.test(book.out[calc]!)
        ? book.out[calc]!.replace(/\bfullCalcOnLoad\s*=\s*("[^"]*"|'[^']*')/, 'fullCalcOnLoad="1"')
        : book.out[calc]!.replace(/^<calcPr\b/, '<calcPr fullCalcOnLoad="1"'),
    );
  else {
    const after = ['definedNames', 'externalReferences', 'functionGroups', 'sheets']
      .map((n) =>
        book.tokens.findIndex((t) => t.name === n && (t.kind === 'close' || t.kind === 'empty')),
      )
      .find((i) => i >= 0);
    if (after === undefined) refuse('unsupported');
    set(book, after!, `${book.out[after!]!}<calcPr fullCalcOnLoad="1"/>`);
  }
  for (const name of ctx.pkg.order) if (name === 'xl/calcChain.xml') ctx.dropped.add(name); // rebuilt by Excel
}

function classify(
  format: OfficeFormat,
  names: string[],
  changes: Set<CopyChange>,
  dropped: Set<string>,
) {
  for (const n of names) {
    if (n.startsWith('_xmlsignatures/')) refuse('signed');
    if (/vbaProject\.bin$|vbaData\.xml$/i.test(n)) refuse('macros');
    if (format === 'xlsx' && EXTERNAL_DATA.test(n)) refuse('external_data');
    if (XML_PART.test(n)) continue;
    if (THUMBNAIL.test(n)) {
      dropped.add(n);
      changes.add('thumbnail_removed');
    } else if (PRINTER.test(n)) {
      dropped.add(n);
      changes.add('printer_settings_removed');
    } else if (PICTURE.test(n)) {
      dropped.add(n);
      changes.add('pictures_removed');
    } else if (format !== 'docx' && /\/embeddings\/[^/]+\.xlsx$/i.test(n)) {
      dropped.add(n); // checked below: only chart workbooks may go
      changes.add('chart_data_removed');
    } else refuse('embedded'); // OLE objects, ActiveX, audio/video, fonts…: never dropped silently
  }
}

/** Build the copy. Throws CopyError with the reason when no safe copy can be made. */
export function sanitizeOffice(
  bytes: Uint8Array,
  format: OfficeFormat,
  terms: readonly string[],
  known: readonly string[] = [],
): Built {
  let names: string[];
  try {
    names = listZip(bytes).map((e) => e.name);
  } catch (e) {
    const r = e instanceof ZipError ? e.reason : 'malformed';
    return refuse(r === 'too_large' || r === 'encrypted' || r === 'timeout' ? r : 'unsupported');
  }
  const changes = new Set<CopyChange>();
  const dropped = new Set<string>();
  classify(format, names, changes, dropped);
  let pkg: Package;
  try {
    pkg = readPackage(bytes);
  } catch (e) {
    if (e instanceof ZipError) refuse(e.reason === 'too_large' ? 'too_large' : 'unsupported');
    return refuse('unsupported');
  }
  const main = mainPart(pkg);
  if (main.type !== MAIN_TYPES[format])
    refuse(/macroEnabled/i.test(main.type) ? 'macros' : 'unsupported');
  // Embedded workbooks may only be dropped when they are chart data.
  for (const [source, rels] of pkg.rels)
    for (const r of rels)
      if (
        r.part &&
        /\/embeddings\//.test(r.part) &&
        dropped.has(r.part) &&
        !/\/charts\//.test(source)
      )
        refuse('embedded');
  if ([...pkg.xml.entries()].some(([n, x]) => n.startsWith('customXml/') && /DataMashup/.test(x)))
    refuse('external_data');
  const ctx: Ctx = {
    format,
    terms,
    pkg,
    parts: new Map([...pkg.tokens].map(([n, t]) => [n, partOf(n, t)])),
    nodes: [],
    views: [],
    values: new Set(known),
    changes,
    dropped,
  };
  for (const p of ctx.parts.values()) sweep(ctx, p, modelOf(format, p.name));
  const formulas: FormulaCell[] = [];
  if (format === 'xlsx') ctx.views.push(...sheetViews(ctx, formulas));
  for (const p of ctx.parts.values()) {
    const m = modelOf(format, p.name);
    if (m && m !== SHEET) ctx.views.push(...textViews(ctx, p, m));
  }
  const edits = editsFor(ctx.views, terms, ctx.values);
  const rewritten = applyEdits(ctx, edits);
  if (format === 'pptx' && edits.size) changes.add('text_may_reflow');
  if (format === 'xlsx' && edits.size) recalculate(ctx, formulas, rewritten);
  unreference(ctx);
  const changed = new Map<string, string>();
  for (const p of ctx.parts.values()) {
    if (!p.changed || dropped.has(p.name)) continue;
    for (const [from, to] of p.drops) for (let k = from; k <= to; k++) p.out[k] = '';
    changed.set(p.name, p.out.join(''));
  }
  const out = writePackage(pkg, changed, dropped);
  verifyOffice(out, format, ctx.values);
  return { bytes: out, changes: [...changes], values: [...ctx.values] };
}

/**
 * Independent check of a generated package, separate from the detector: it must read strictly,
 * keep the right main part, hold no part that cannot be inspected, keep none of the removed
 * properties, and no replaced value may appear in any part's raw XML, its decoded character
 * data and attributes, or all its character data run together (whitespace and case ignored).
 */
export function verifyOffice(bytes: Uint8Array, format: OfficeFormat, values: Iterable<string>) {
  let pkg: Package;
  try {
    pkg = readPackage(bytes);
  } catch (e) {
    if (e instanceof PackageError || e instanceof ZipError) return refuse('unverified');
    throw e;
  }
  if (mainPart(pkg).type !== MAIN_TYPES[format] || pkg.binary.size) refuse('unverified');
  const list = needles(values);
  for (const [name, xml] of pkg.xml) {
    const tokens = pkg.tokens.get(name)!;
    const chars = tokens
      .filter((t) => t.kind === 'chars')
      .map((t) => decodeXml(t.raw))
      .join('');
    if (!absent([xmlEverything(xml), chars, xml], list) || /\bo:gfxdata\s*=/.test(xml))
      refuse('unverified');
    for (const tag of REMOVED_PROPERTIES[name] ?? [])
      if (tokens.some((t) => t.name === tag)) refuse('unverified');
  }
}

export const isCopyError = (e: unknown): e is CopyError => e instanceof CopyError;
