// Ephemeral in-memory pseudonymization vault (RAM-only per tab; never persisted to disk or storage).
import type { SensitiveFinding } from '../core/types';

export const VAULT_TOKEN_RE = /\[(?:EMAIL|PHONE|SSN|TOKEN|TERM|CARD|PASSWORD|KEY|SENSITIVE)_\d+\]/g;

const CATEGORY_TAGS: Record<string, string> = {
  email: 'EMAIL',
  phone: 'PHONE',
  ssn: 'SSN',
  token: 'TOKEN',
  api_key: 'TOKEN',
  bearer_token: 'TOKEN',
  confidential: 'TERM',
  payment_card: 'CARD',
  password: 'PASSWORD',
  private_key: 'KEY',
};

export interface VaultEntry {
  placeholder: string;
  value: string;
  category: string;
}

/**
 * Assigns stable, numbered placeholders per tab session (e.g. [EMAIL_1], [EMAIL_2], [TERM_1])
 * so AI chats preserve referential integrity while real values stay strictly in browser RAM.
 */
export class SessionVault {
  private readonly toPlaceholder = new Map<string, string>();
  private readonly toOriginal = new Map<string, VaultEntry>();
  private readonly counters = new Map<string, number>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly maxEntries = 200) {}

  private tagFor(types: Set<string>): string {
    if (types.has('token') || types.has('api_key') || types.has('bearer_token')) return 'TOKEN';
    if (types.size === 1) {
      const only = [...types][0]!;
      return CATEGORY_TAGS[only] ?? 'SENSITIVE';
    }
    return 'SENSITIVE';
  }

  /** Return an existing placeholder for (tag, value) or mint the next numbered one. */
  pseudonymize(tag: string, rawValue: string): string {
    const normalized = rawValue.trim();
    const key = `${tag}:${normalized.toLowerCase()}`;
    const existing = this.toPlaceholder.get(key);
    if (existing) return existing;
    if (this.toOriginal.size >= this.maxEntries) {
      return `[REDACTED_${tag}]`;
    }
    const next = (this.counters.get(tag) ?? 0) + 1;
    this.counters.set(tag, next);
    const token = `[${tag}_${next}]`;
    this.toPlaceholder.set(key, token);
    this.toOriginal.set(token, { placeholder: token, value: rawValue, category: tag });
    this.notify();
    return token;
  }

  /** Redact text using consistent session-scoped placeholders instead of generic [REDACTED_*]. */
  redactText(text: string, findings: SensitiveFinding[]): string {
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
      } else {
        ranges.push({ start: f.start, end: f.end, types: new Set([f.type]) });
      }
    }
    let output = '';
    let cursor = 0;
    for (const r of ranges) {
      const raw = text.slice(r.start, r.end);
      const tag = this.tagFor(r.types);
      output += text.slice(cursor, r.start) + this.pseudonymize(tag, raw);
      cursor = r.end;
    }
    return output + text.slice(cursor);
  }

  resolve(placeholder: string): VaultEntry | undefined {
    return this.toOriginal.get(placeholder);
  }

  size(): number {
    return this.toOriginal.size;
  }

  entries(): VaultEntry[] {
    return [...this.toOriginal.values()];
  }

  clear(): void {
    if (!this.toOriginal.size) return;
    this.toPlaceholder.clear();
    this.toOriginal.clear();
    this.counters.clear();
    this.notify();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }
}
