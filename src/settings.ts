import { browser } from 'wxt/browser';
import { DEFAULT_POLICY, parsePolicy, safePolicy } from './core/policy';
import type { PolicyConfig } from './core/types';

export interface Settings {
  enabled: boolean;
  policy: PolicyConfig;
}
export const defaultSettings = (): Settings => ({
  enabled: true,
  policy: structuredClone(DEFAULT_POLICY),
});
export function normalizeSettings(value: unknown): Settings {
  if (!value || typeof value !== 'object') return defaultSettings();
  const v = value as Record<string, unknown>;
  // Invalid settings fail back to enabled, safe defaults as one atomic configuration.
  try {
    if (typeof v.enabled !== 'boolean') return defaultSettings();
    return { enabled: v.enabled, policy: parsePolicy(v.policy) };
  } catch {
    return defaultSettings();
  }
}
export async function loadSettings(): Promise<Settings> {
  const result = await browser.storage.local.get('settings');
  return normalizeSettings(result.settings);
}
export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({
    settings: { enabled: settings.enabled, policy: parsePolicy(settings.policy) },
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
export { safePolicy };
