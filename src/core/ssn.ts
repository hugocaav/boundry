// Candidate ranges remain in original UTF-16 coordinates, including Unicode digits.
const digits = '0-9\\uFF10-\\uFF19\\u0660-\\u0669\\u06F0-\\u06F9';
const separators = ' \\t\\u00A0\\u2010-\\u2015./-';
const candidates = new RegExp(
  `(?<![\\p{L}\\p{N}_])([${digits}]{3})([${separators}]{0,4})([${digits}]{2})([${separators}]{0,4})([${digits}]{4})(?![\\p{L}\\p{N}_])`,
  'gu',
);
const label =
  /\b(?:ssn|social[\s_-]+security(?:[\s_-]+number)?|n[uú]mero\s+(?:de\s+)?seguro\s+social|seguro\s+social)\b/giu;
const precedingNumber = new RegExp(`[${digits}][${separators}]{0,4}$`, 'u');
const followingNumber = new RegExp(`^[${separators}]{0,4}[${digits}]`, 'u');
const CONTEXT_LIMIT = 80;
function normalizeDigits(value: string): string {
  return value
    .replace(/[０-９٠-٩۰-۹]/g, (c) => {
      const code = c.charCodeAt(0);
      const base = code >= 0xff10 ? 0xff10 : code >= 0x6f0 ? 0x6f0 : 0x660;
      return String(code - base);
    })
    .replace(/\D/g, '');
}
function labeledContext(before: string, after: string): boolean {
  // Sentence boundaries and intervening numbers stop association with unrelated values.
  const left = before
    .normalize('NFKC')
    .split(/[.!?;]/)
    .at(-1)!;
  const right = after.normalize('NFKC').split(/[.!?;]/)[0]!;
  return (
    [...left.matchAll(label)].some((m) => !/\p{N}/u.test(left.slice(m.index + m[0].length))) ||
    [...right.matchAll(label)].some((m) => !/\p{N}/u.test(right.slice(0, m.index)))
  );
}
export function ssnCandidates(text: string): { start: number; end: number }[] {
  const results: { start: number; end: number }[] = [];
  for (const m of text.matchAll(candidates)) {
    const value = normalizeDigits(m[0]);
    if (
      ['000', '666'].includes(value.slice(0, 3)) ||
      Number(value.slice(0, 3)) >= 900 ||
      value.slice(3, 5) === '00' ||
      value.slice(5) === '0000'
    )
      continue;
    const start = m.index,
      end = start + m[0].length;
    if (
      precedingNumber.test(text.slice(Math.max(0, start - 8), start)) ||
      followingNumber.test(text.slice(end, end + 8))
    )
      continue;
    const dashed = /^[-\u2010-\u2015]$/u.test(m[2]!) && /^[-\u2010-\u2015]$/u.test(m[4]!);
    if (
      dashed ||
      labeledContext(
        text.slice(Math.max(0, start - CONTEXT_LIMIT), start),
        text.slice(end, end + CONTEXT_LIMIT),
      )
    )
      results.push({ start, end });
  }
  return results;
}
