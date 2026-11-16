import type { SensitiveFinding } from './types';

/** The placeholder for one redacted range covering findings of these types. */
export const placeholder = (types: Set<string>) =>
  `[REDACTED_${types.has('token') ? 'TOKEN' : types.size === 1 ? [...types][0]!.toUpperCase() : 'SENSITIVE'}]`;

export function redact(text: string, findings: SensitiveFinding[]): string {
  const sorted = [...findings].sort((a, b) => a.start - b.start || b.end - a.end);
  const ranges: { start: number; end: number; types: Set<string> }[] = [];
  for (const f of sorted) {
    if (
      !Number.isInteger(f.start) ||
      !Number.isInteger(f.end) ||
      f.start < 0 ||
      f.end > text.length ||
      f.end <= f.start
    )
      throw new RangeError('Invalid redaction range.');
    const last = ranges.at(-1);
    if (last && f.start < last.end) {
      last.end = Math.max(last.end, f.end);
      last.types.add(f.type);
    } else ranges.push({ start: f.start, end: f.end, types: new Set([f.type]) });
  }
  let output = '';
  let cursor = 0;
  for (const r of ranges) {
    output += text.slice(cursor, r.start) + placeholder(r.types);
    cursor = r.end;
  }
  return output + text.slice(cursor);
}
