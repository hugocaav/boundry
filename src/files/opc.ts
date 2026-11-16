import { zipSync, strToU8, type Zippable } from 'fflate';
import { decodeXmlPart, XML_PART } from './ooxml';
import type { Budget } from './limits';
import { parseXml, tagAttributes, type Token } from './xml';
import { readZip } from './zip';

/**
 * An Office (OPC) package, read strictly: bounded ZIP, every XML part decoded and well-formed,
 * content types for every part, relationship ids unique and internal targets present. Anything
 * else throws PackageError: readers could disagree about such a package, so it is not rewritten.
 */
export class PackageError extends Error {}
const fail = (why: string): never => {
  throw new PackageError(why);
};

export interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
  /** Absolute part name of an internal target. */
  part?: string;
}
export interface Package {
  /** Entry names in archive order. */
  order: string[];
  /** Exact bytes of every entry. */
  raw: Map<string, Uint8Array>;
  binary: Map<string, Uint8Array>;
  /** Decoded XML parts and their tokens. */
  xml: Map<string, string>;
  tokens: Map<string, Token[]>;
  /** Relationships by source part ('' for the package). */
  rels: Map<string, Rel[]>;
  contentType(name: string): string | undefined;
}

export const relsPartOf = (source: string) => {
  const slash = source.lastIndexOf('/');
  return `${source.slice(0, slash + 1)}_rels/${source.slice(slash + 1)}.rels`;
};
const sourceOf = (relsPart: string) => relsPart.replace(/(^|\/)_rels\/([^/]*)\.rels$/, '$1$2');

/** Resolve a relationship target against its source part (OPC rules; no escaping outside). */
export function resolve(source: string, target: string): string {
  const base = target.startsWith('/') ? [] : source.split('/').slice(0, -1);
  for (const seg of decodeURIComponent(target.replace(/^\//, '').split('#')[0]!).split('/')) {
    if (seg === '..') {
      if (!base.length) fail('target outside the package');
      base.pop();
    } else if (seg && seg !== '.') base.push(seg);
  }
  return base.join('/');
}

export function readPackage(bytes: Uint8Array, budget?: Budget): Package {
  let files: Map<string, Uint8Array>;
  try {
    files = readZip(bytes, budget);
  } catch (e) {
    throw e instanceof Error && /too_large|timeout/.test(e.message) ? e : new PackageError('zip');
  }
  const order = [...files.keys()];
  const xml = new Map<string, string>();
  const tokens = new Map<string, Token[]>();
  const binary = new Map<string, Uint8Array>();
  for (const [name, data] of files) {
    if (!XML_PART.test(name)) {
      binary.set(name, data);
      continue;
    }
    const text = decodeXmlPart(data) ?? fail(`undecodable ${name}`);
    try {
      tokens.set(name, parseXml(text));
    } catch {
      fail(`ill-formed ${name}`);
    }
    xml.set(name, text);
  }
  const types = tokens.get('[Content_Types].xml') ?? fail('no content types');
  const defaults = new Map<string, string>();
  const overrides = new Map<string, string>();
  for (const t of types) {
    if (t.kind !== 'empty' && t.kind !== 'open') continue;
    const a = Object.fromEntries(tagAttributes(t.raw));
    if (t.name === 'Default') {
      const ext = a.Extension?.toLowerCase() ?? fail('default without extension');
      if (defaults.has(ext) || !a.ContentType) fail('ambiguous default');
      defaults.set(ext, a.ContentType!);
    } else if (t.name === 'Override') {
      const part = a.PartName?.replace(/^\//, '').toLowerCase() ?? fail('override without part');
      if (overrides.has(part) || !a.ContentType) fail('ambiguous override');
      overrides.set(part, a.ContentType!);
    }
  }
  const lower = new Set(order.map((n) => n.toLowerCase()));
  for (const part of overrides.keys()) if (!lower.has(part)) fail(`override for missing ${part}`);
  const contentType = (name: string) =>
    overrides.get(name.toLowerCase()) ??
    defaults.get(name.slice(name.lastIndexOf('.') + 1).toLowerCase());
  for (const name of order)
    if (name !== '[Content_Types].xml' && !contentType(name)) fail(`no content type for ${name}`);
  const rels = new Map<string, Rel[]>();
  for (const name of order.filter((n) => /(^|\/)_rels\/[^/]*\.rels$/.test(n))) {
    const source = sourceOf(name);
    if (source && !files.has(source)) fail(`relationships for missing ${source}`);
    const list: Rel[] = [];
    for (const t of tokens.get(name)!) {
      if (t.name !== 'Relationship') continue;
      const a = Object.fromEntries(tagAttributes(t.raw));
      if (!a.Id || !a.Type || a.Target === undefined || list.some((r) => r.id === a.Id))
        fail(`bad relationship in ${name}`);
      const external = a.TargetMode === 'External';
      const rel: Rel = { id: a.Id!, type: a.Type!, target: a.Target!, external };
      if (!external) {
        rel.part = resolve(source, a.Target!);
        // Office leaves a few optional internal targets dangling; anything else must exist.
        if (!files.has(rel.part) && !/\/(customXml|printerSettings)$/.test(a.Type!))
          fail(`missing target ${rel.part}`);
      }
      list.push(rel);
    }
    rels.set(source, list);
  }
  return { order, raw: files, binary, xml, tokens, rels, contentType };
}

/** Main part and its content type, from the package relationship. */
export function mainPart(pkg: Package): { part: string; type: string } {
  const doc = (pkg.rels.get('') ?? []).filter((r) =>
    r.type.endsWith('/relationships/officeDocument'),
  );
  if (doc.length !== 1 || !doc[0]!.part) fail('no single main part');
  return { part: doc[0]!.part!, type: pkg.contentType(doc[0]!.part!) ?? '' };
}

/** Serialize: changed XML as UTF-8 (declaration updated), unchanged parts byte-for-byte. */
export function writePackage(
  pkg: Package,
  changed: Map<string, string>,
  dropped: Set<string>,
): Uint8Array {
  const out: Zippable = {};
  for (const name of pkg.order) {
    if (dropped.has(name)) continue;
    const next = changed.get(name);
    const data =
      next === undefined
        ? pkg.raw.get(name)!
        : strToU8(next.replace(/^(\s*<\?xml\b[^>]*?\bencoding\s*=\s*["'])[^"']*/i, '$1UTF-8'));
    out[name] = [data, { level: 6 }];
  }
  return zipSync(out);
}
