import { placeholder } from '../core/redactor';
import type { SensitiveFinding } from '../core/types';
import { assessFile } from '../profile';
import { refuse } from './copy';

/**
 * A logical text assembled from many pieces (XML text nodes, CSV cells, JSON strings), where every
 * character maps back to (node, offset), or to -1 for a separator the format adds (paragraph,
 * cell, row). Findings on the logical text become edits of exactly the nodes that hold them, so a
 * value split across pieces is still one value.
 */
export interface View {
  text: string;
  node: number[];
  offset: number[];
}
export const emptyView = (): View => ({ text: '', node: [], offset: [] });
export function push(v: View, text: string, node = -1) {
  v.text += text;
  for (let i = 0; i < text.length; i++) {
    v.node.push(node);
    v.offset.push(node < 0 ? -1 : i);
  }
}
// The inspector also scans text with line breaks after/before -/._@: removed (values wrapped
// across lines); the same variant is scanned here so whatever it finds can be replaced.
export function rejoined(v: View): View {
  const out = emptyView();
  for (let i = 0; i < v.text.length; i++) {
    const c = v.text[i]!;
    if (
      c === '\n' &&
      v.node[i]! < 0 &&
      (/[-/._@:]/.test(v.text[i - 1] ?? '') || /[-/._@]/.test(v.text[i + 1] ?? ''))
    )
      continue;
    out.text += c;
    out.node.push(v.node[i]!);
    out.offset.push(v.offset[i]!);
  }
  return out;
}

export const scan = (text: string, terms: readonly string[]): SensitiveFinding[] => {
  if (!text.trim()) return [];
  const result = assessFile(text, terms);
  if (result.reason) refuse('unverified');
  return result.findings;
};

export interface NodeEdit {
  cut: Set<number>;
  insert: Map<number, string>;
  /** Types of every finding that touched this node. */
  types: Set<string>;
}

/**
 * Scan the views (and their line-rejoined variants). Findings sharing a position (overlapping,
 * or one value seen in two views) merge into one replacement; its placeholder takes the place of
 * the first character. Every replaced value is added to `values`.
 */
export function editsFor(
  views: View[],
  terms: readonly string[],
  values: Set<string>,
): Map<number, NodeEdit> {
  const owner = new Map<string, number>();
  const parent: number[] = [];
  const types: Set<string>[] = [];
  const positions: [number, number][][] = [];
  const root = (g: number): number => (parent[g] === g ? g : (parent[g] = root(parent[g]!)));
  for (const view of views)
    for (const v of [view, rejoined(view)])
      for (const f of scan(v.text, terms)) {
        values.add(v.text.slice(f.start, f.end));
        const g = parent.length;
        parent.push(g);
        types.push(new Set([f.type]));
        positions.push([]);
        for (let k = f.start; k < f.end; k++) {
          if (v.node[k]! < 0) continue;
          const key = `${v.node[k]}:${v.offset[k]}`;
          const other = owner.get(key);
          if (other === undefined) owner.set(key, g);
          else parent[root(other)] = root(g);
          positions[g]!.push([v.node[k]!, v.offset[k]!]);
        }
      }
  const merged = new Map<number, { types: Set<string>; at: [number, number][] }>();
  for (let g = 0; g < parent.length; g++) {
    const r = root(g);
    const m = merged.get(r) ?? { types: new Set<string>(), at: [] };
    types[g]!.forEach((t) => m.types.add(t));
    m.at.push(...positions[g]!);
    merged.set(r, m);
  }
  const edits = new Map<number, NodeEdit>();
  const edit = (n: number) =>
    edits.get(n) ?? edits.set(n, { cut: new Set(), insert: new Map(), types: new Set() }).get(n)!;
  for (const { types: kinds, at } of merged.values()) {
    if (!at.length) continue;
    at.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const [n0, o0] = at[0]!;
    edit(n0).insert.set(o0, placeholder(kinds));
    for (const [n, o] of at) {
      edit(n).cut.add(o);
      kinds.forEach((t) => edit(n).types.add(t));
    }
  }
  return edits;
}

/** The new text of one node. */
export function applyEdit(text: string, e: NodeEdit): string {
  let out = '';
  for (let k = 0; k <= text.length; k++) {
    const label = e.insert.get(k);
    if (label !== undefined) out += label;
    if (k < text.length && !e.cut.has(k)) out += text[k];
  }
  return out;
}

/** True when no replaced value appears in any of the given decoded texts. */
export function absent(texts: string[], needles: string[]): boolean {
  const hay = texts.map((t) => t.replace(/\s+/g, '').toLowerCase());
  return !needles.some((n) => hay.some((h) => h.includes(n)));
}
