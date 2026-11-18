/**
 * Telephone recognition. Supported (anything else is a documented miss, see docs/TECHNICAL-REPORT.md §3.1):
 *  1. formatted NANP: 303-555-0142, (303) 555-0142, +1 303.555.0142          → 'identifiable-phone'
 *  2. international with a leading "+": +44 7700 900123, +442079460958,
 *     +33 1 23 45 67 89 (8–15 digits, E.164 length)                         → 'international-phone'
 *  3. any 9–15 digit number (compact, national "07700 900123", Spanish
 *     "612 345 678") whose nearest label in the same sentence or table row is
 *     a telephone word, or whose table column header is one                 → 'context-phone'
 *  4. a text that is nothing but a compact NANP number ("2025550147")       → 'standalone-phone'
 * A bare ten-digit number inside other text is NOT a phone: identifier labels (invoice, order,
 * account, "#", …) win when they are nearer than a telephone word, and dates are never phones.
 */
const PHONE_WORDS =
  '\\b(?:tele?phone|phone|ph|tel|mobile|cell(?:phone)?|fax|whats ?app|sms|call|contact|tel[eé]fono|tfno|m[oó]vil|celular|contacto|ll[aá]m(?:ar|e|enos|anos))\\b';
const ID_WORDS =
  '\\b(?:ids?|identifier|invoice|order|transaction|txn|account|acct|ref|reference|ticket|case|sku|serial|tracking|zip|postal|routing|iban|swift|isbn|upc|ean|confirmation|booking|reservation|policy|claim|member|customer|employee|badge|part|product|item|batch|lot|po|factura|pedido|cuenta|referencia|c[oó]digo|expediente|folio|cliente)\\b|#|\\bno\\.|\\bn[ºo°]';
const PHONE_LABEL = new RegExp(PHONE_WORDS, 'giu');
const ID_LABEL = new RegExp(ID_WORDS, 'giu');
const NANP_ONLY = /^(?:\+?1[ .-]?)?[2-9](?!11)\d{2}[2-9]\d{6}$/;
const FORMATTED_NANP =
  /(?<![\p{L}\p{N}_+])(?:\+1[ .-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[ .-][2-9]\d{2}[ .-]\d{4}(?![\p{L}\p{N}_])/gu;
// Each repetition consumes exactly one digit after at most two separators, so the parse is unique
// (linear) and the E.164 length (8–15 digits) is part of the pattern: backtracking stops at the
// phone instead of swallowing a following number. Covers "+44 7700 900123", "+4420 7946 0958",
// "+44 (0)20 7946 0958".
const INTERNATIONAL = /(?<![\p{L}\p{N}_+])\+[1-9](?:[ ().-]{0,2}\d){7,14}(?![\p{L}\p{N}_])/gu;
// Phone-shaped numbers: separated groups of at most six digits, or one compact run.
const NUMBER =
  /(?<![\p{L}\p{N}_+])(?<!\d[.,/:-])(?:\+?\(?\d{1,6}\)?(?:[ .-]\(?\d{1,6}\)?){1,6}|\+?\d{9,15})(?![\p{L}\p{N}_]|[.,/:-]\d)/gu;
const DATE = /^(?:\d{4}[-./ ]\d{1,2}[-./ ]\d{1,2}|\d{1,2}[-./ ]\d{1,2}[-./ ]\d{2,4})(?:\D|$)/;
const CONTEXT_LIMIT = 80;

type Kind = 'phone' | 'id' | null;
const digitCount = (s: string) => s.replace(/\D/g, '').length;

/** Nearest label on one side of a number. Another number in between breaks the association. */
function nearest(segment: string, side: 'left' | 'right'): Kind {
  const labels = [
    ...[...segment.matchAll(PHONE_LABEL)].map((m) => ({ m, kind: 'phone' as const })),
    ...[...segment.matchAll(ID_LABEL)].map((m) => ({ m, kind: 'id' as const })),
  ].map(({ m, kind }) => ({ at: m.index, end: m.index + m[0].length, kind }));
  if (!labels.length) return null;
  // Ties go to the identifier label: an ambiguous number is not a phone.
  const pick = labels.reduce((a, b) =>
    side === 'left'
      ? b.end > a.end || (b.end === a.end && b.kind === 'id')
        ? b
        : a
      : b.at < a.at || (b.at === a.at && b.kind === 'id')
        ? b
        : a,
  );
  const between = side === 'left' ? segment.slice(pick.end) : segment.slice(0, pick.at);
  return /\p{N}/u.test(between) ? null : pick.kind;
}

/** A sentence or line ends the association; a table cell ("Phone\t202…") does not. */
function labelled(text: string, start: number, end: number): Kind {
  const left = text
    .slice(Math.max(0, start - CONTEXT_LIMIT), start)
    .split(/[!?;\n]|\.(?=\s)/u)
    .at(-1)!;
  const right = text.slice(end, end + CONTEXT_LIMIT).split(/[!?;\n]|\.(?=\s|$)/u)[0]!;
  return nearest(left, 'left') ?? (nearest(right, 'right') === 'phone' ? 'phone' : null);
}

/**
 * Column header of the cell at `start`: the first line of the block of consecutive lines with the
 * same number of tab (or, without tabs, comma) separated cells. Sparse spreadsheet rows (omitted
 * empty cells) change the count and get no header: a miss, never a wrong association.
 * ponytail: position-based, no CSV quote parsing; quoted commas just make the counts differ.
 * Lines longer than MAX_ROW are not treated as table rows (keeps the lookup linear).
 */
const MAX_ROW = 2_000;
function header(text: string, start: number, tops: Map<number, number>): Kind {
  // Searches are bounded to MAX_ROW characters, so a huge single line costs O(1) per number.
  const from = Math.max(0, start - MAX_ROW);
  const back = text.slice(from, start).lastIndexOf('\n');
  if (back < 0 && from > 0) return null;
  const lineStart = from + back + 1;
  const ahead = text.slice(start, lineStart + MAX_ROW + 1).indexOf('\n');
  if (ahead < 0 && lineStart + MAX_ROW < text.length) return null;
  const endOf = (s: number) => (text.indexOf('\n', s) + 1 || text.length + 1) - 1;
  const lineOf = (s: number) => text.slice(s, endOf(s));
  const line = lineOf(lineStart);
  const delimiter = line.includes('\t') ? '\t' : line.includes(',') ? ',' : null;
  if (!delimiter) return null;
  const count = line.split(delimiter).length;
  const topOf = (s: number): number => {
    const cached = tops.get(s);
    if (cached !== undefined) return cached;
    let top = s;
    if (s > 0) {
      const prev = text.lastIndexOf('\n', s - 2) + 1;
      if (lineOf(prev).split(delimiter).length === count) top = topOf(prev);
    }
    tops.set(s, top);
    return top;
  };
  const top = topOf(lineStart);
  if (top === lineStart) return null;
  const column = text.slice(lineStart, start).split(delimiter).length - 1;
  const cell = lineOf(top).split(delimiter)[column]?.trim() ?? '';
  if (/\p{N}/u.test(cell)) return null; // a data row, not a header
  if (new RegExp(ID_WORDS, 'iu').test(cell)) return 'id';
  return new RegExp(PHONE_WORDS, 'iu').test(cell) ? 'phone' : null;
}

export type PhoneRule =
  'identifiable-phone' | 'international-phone' | 'context-phone' | 'standalone-phone';

export function phoneCandidates(text: string): { start: number; end: number; rule: PhoneRule }[] {
  const found: { start: number; end: number; rule: PhoneRule }[] = [];
  const covered = new Uint8Array(text.length); // first rule to claim a span wins; linear overall
  const add = (start: number, end: number, rule: PhoneRule) => {
    if (covered.subarray(start, end).some(Boolean)) return;
    covered.fill(1, start, end);
    found.push({ start, end, rule });
  };
  for (const m of text.matchAll(FORMATTED_NANP))
    add(m.index, m.index + m[0].length, 'identifiable-phone');
  for (const m of text.matchAll(INTERNATIONAL)) {
    const n = digitCount(m[0]);
    if (n >= 8 && n <= 15) add(m.index, m.index + m[0].length, 'international-phone');
  }
  const whole = text.trim();
  if (NANP_ONLY.test(whole)) {
    const start = text.indexOf(whole);
    add(start, start + whole.length, 'standalone-phone');
  }
  // Rules 3 need a telephone word somewhere (label or header); without one, skip the scan.
  if (!new RegExp(PHONE_WORDS, 'iu').test(text)) return found;
  // Rows are top-down, so each line's header lookup reuses the previous line's (linear overall).
  const tops = new Map<number, number>();
  for (const m of text.matchAll(NUMBER)) {
    const n = digitCount(m[0]);
    if (n < 9 || n > 15 || DATE.test(m[0])) continue;
    const start = m.index,
      end = start + m[0].length;
    const near = labelled(text, start, end);
    if (near === 'phone' || (near === null && header(text, start, tops) === 'phone'))
      add(start, end, 'context-phone');
  }
  return found;
}
