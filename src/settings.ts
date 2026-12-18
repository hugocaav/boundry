import { browser } from 'wxt/browser';
import { parsePolicy } from './core/policy';
import { parsePacks, type PackId } from './compliance/packs';

export type { PackId };

export interface Settings {
  enabled: boolean;
  /** Company-specific literal terms (client names, codenames, labels). Matches warn. */
  terms: string[];
  /** Enabled local compliance packs (HIPAA, Dev/SecOps, PCI-DSS, Legal). */
  packs?: PackId[];
  /** Ephemeral in-memory pseudonymization vault & live DOM unmasking. Defaults to false. */
  vaultEnabled?: boolean;
  /** True when one or more fields are enforced by IT via chrome.storage.managed. */
  managed?: boolean;
  locked?: { enabled: boolean; vaultEnabled: boolean };
  local?: Settings;
}

export const MAX_TERMS = 50;
export const defaultSettings = (): Settings => ({
  enabled: true,
  terms: [],
});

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
    if (v.version === 2 || v.version === 3) {
      const packs = parsePacks(v.packs);
      const out: Settings = {
        enabled: v.enabled,
        terms: parseTerms(v.terms ?? []),
      };
      if (packs.length) out.packs = packs;
      if (v.vaultEnabled === true) out.vaultEnabled = true;
      return out;
    }
    // Legacy v1 stored a full policy; only its activation survives migration.
    parsePolicy(v.policy);
    return { ...defaults, enabled: v.enabled };
  } catch {
    return defaults;
  }
}

/** Merge optional IT-managed policy (zero-server enterprise governance via chrome.storage.managed). */
export function applyManagedPolicy(local: Settings, managed: unknown): Settings {
  if (!managed || typeof managed !== 'object') return local;
  const m = managed as Record<string, unknown>;
  const hasAny =
    typeof m.enabled === 'boolean' ||
    Array.isArray(m.terms) ||
    Array.isArray(m.packs) ||
    typeof m.vaultEnabled === 'boolean';
  if (!hasAny) return local;
  let managedTerms: string[] = [];
  let managedPacks: PackId[] = [];
  try {
    if (Array.isArray(m.terms)) managedTerms = parseTerms(m.terms);
  } catch {
    /* ignore malformed managed terms */
  }
  try {
    if (Array.isArray(m.packs)) managedPacks = parsePacks(m.packs);
  } catch {
    /* ignore malformed managed packs */
  }
  const mergedTerms = parseTerms([...managedTerms, ...local.terms].slice(0, MAX_TERMS));
  const mergedPacks = [...new Set([...managedPacks, ...(local.packs ?? [])])];
  return {
    enabled: typeof m.enabled === 'boolean' ? m.enabled : local.enabled,
    terms: mergedTerms,
    packs: mergedPacks,
    vaultEnabled: typeof m.vaultEnabled === 'boolean' ? m.vaultEnabled : local.vaultEnabled,
    managed: true,
    local,
    locked: {
      enabled: typeof m.enabled === 'boolean',
      vaultEnabled: typeof m.vaultEnabled === 'boolean',
    },
  };
}

async function readManaged(): Promise<unknown> {
  try {
    const storage = browser.storage as unknown as {
      managed?: { get(keys?: null): Promise<Record<string, unknown>> };
    };
    if (!storage?.managed?.get) return undefined;
    return await storage.managed.get(null);
  } catch {
    return undefined;
  }
}

export async function loadSettings(): Promise<Settings> {
  const [result, managed] = await Promise.all([
    browser.storage.local.get('settings'),
    readManaged(),
  ]);
  return applyManagedPolicy(normalizeSettings(result.settings), managed);
}

export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({
    settings: {
      version: 3,
      enabled: settings.enabled,
      terms: parseTerms(settings.terms),
      packs: parsePacks(settings.packs ?? []),
      vaultEnabled: settings.vaultEnabled ?? false,
    },
  });
}

export function watchSettings(callback: (settings: Settings) => void): () => void {
  const listener: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if ((area === 'local' && changes.settings) || area === 'managed') {
      void loadSettings().then(callback);
    }
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
