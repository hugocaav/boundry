import { browser } from 'wxt/browser';
import { configureLanguagePersistence, setLanguage } from './i18n';
// Separate UI preferences so language changes never dismiss a protection review.
export function connectLocale(resetToEnglish = false) {
  if (resetToEnglish) setLanguage('en');
  let revision = 0;
  let disposed = false;
  const listener: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area === 'local' && changes.language) {
      revision++;
      setLanguage(changes.language.newValue === 'es' ? 'es' : 'en');
    }
  };
  browser.storage.onChanged.addListener(listener);
  configureLanguagePersistence(async (language) => {
    await browser.storage.local.set({ language });
  });
  const initial = revision;
  const ready = (
    resetToEnglish
      ? browser.storage.local.set({ language: 'en' }).then(() => ({ language: 'en' }))
      : browser.storage.local.get('language')
  ).then((stored) => {
    if (!disposed && revision === initial) setLanguage(stored.language === 'es' ? 'es' : 'en');
  });
  return {
    ready,
    dispose: () => {
      disposed = true;
      browser.storage.onChanged.removeListener(listener);
    },
  };
}
