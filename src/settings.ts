import { browser } from 'wxt/browser';
import { parsePolicy } from './core/policy';
export interface Settings {
  enabled: boolean;
  /** Company-specific literal terms (client names, codenames, labels). Matches warn. */
  terms: string[];
}
export const MAX_TERMS = 50;
export const defaultSettings = (): Settings => ({ enabled: true, terms: [] });
/** Reject the whole list on any invalid entry; never silently keep a weakened subset. */
export function parseTerms(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > MAX_TERMS) throw new Error('Too many terms.');
  const seen = new Set<string>();
  return input.flatMap((value: unknown) => {
    if (typeof value !== 'string') throw new Error('Invalid term.');
    const term = value.trim();
    if (term.length < 3 || term.length > 100 || /[\r\n]/.test(term) || term.includes('\0'))
      throw new Error('Terms must be 3–100 characters on one line.');
    const key = term.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [term];
  });
}
export function normalizeSettings(value: unknown): Settings {
  const defaults = defaultSettings();
  if (!value || typeof value !== 'object') return defaults;
  const v = value as Record<string, unknown>;
  if (typeof v.enabled !== 'boolean') return defaults;
  try {
    if (v.version === 2) return { enabled: v.enabled, terms: parseTerms(v.terms ?? []) };
    // Legacy v1 stored a full policy; only its activation survives migration.
    parsePolicy(v.policy);
    return { ...defaults, enabled: v.enabled };
  } catch {
    return defaults;
  }
}
export async function loadSettings(): Promise<Settings> {
  const result = await browser.storage.local.get('settings');
  return normalizeSettings(result.settings);
}
export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({
    settings: { version: 2, enabled: settings.enabled, terms: parseTerms(settings.terms) },
  });
}
export function watchSettings(callback: (settings: Settings) => void): () => void {
  const listener: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area === 'local' && changes.settings)
      callback(normalizeSettings(changes.settings.newValue));
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
