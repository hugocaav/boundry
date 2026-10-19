import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { resolveAdapter } from '../src/adapters';
import { installProtection } from '../src/protection';
import { defaultSettings, loadSettings, watchSettings } from '../src/settings';

export default defineContentScript({
  matches: [
    'https://chatgpt.com/*',
    'https://chat.openai.com/*',
    'http://localhost/*',
    'http://127.0.0.1/*',
  ],
  runAt: 'document_start',
  main(ctx) {
    const adapter = resolveAdapter(location);
    if (!adapter) return;
    const protection = installProtection(adapter, defaultSettings());
    // Register before reading storage, so updates cannot fall into an initialization gap.
    let revision = 0;
    const unwatch = watchSettings((settings) => {
      revision++;
      protection.update(settings);
    });
    const initialRevision = revision;
    void loadSettings()
      .then((settings) => {
        if (revision === initialRevision && !ctx.isInvalid) protection.update(settings);
      })
      .catch(() => {
        /* Gate remains closed until settings can be read. */
      });
    const listener: Parameters<typeof browser.runtime.onMessage.addListener>[0] = (message) => {
      if (message && typeof message === 'object' && message.type === 'boundry-status')
        return Promise.resolve(protection.status());
      return undefined;
    };
    browser.runtime.onMessage.addListener(listener);
    ctx.onInvalidated(() => {
      protection.dispose();
      unwatch();
      browser.runtime.onMessage.removeListener(listener);
    });
  },
});
