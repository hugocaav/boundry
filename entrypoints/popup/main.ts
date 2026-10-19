import { browser } from 'wxt/browser';
import { loadSettings } from '../../src/settings';
import '../../src/ui/shared.css';

const state = document.querySelector<HTMLElement>('#state')!;
const site = document.querySelector<HTMLElement>('#site')!;
document.querySelector('#settings')!.addEventListener('click', () => {
  void browser.runtime.openOptionsPage();
});
async function init() {
  const settings = await loadSettings();
  state.textContent = settings.enabled ? 'Protection enabled' : 'Protection disabled';
  document.querySelector('#organization')!.textContent = settings.policy.organization;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  try {
    if (!tab?.id) throw new Error('No active tab');
    const result: unknown = await browser.tabs.sendMessage(tab.id, { type: 'boundry-status' });
    if (!result || typeof result !== 'object') throw new Error('Missing status');
    const status = result as Record<string, unknown>;
    site.textContent = !status.ready
      ? 'Checks unavailable: settings could not be read. Supported sends remain blocked.'
      : !settings.enabled
        ? 'Checks are turned off in settings.'
        : !status.composer
          ? 'No recognized composer on this page. Protection is unavailable.'
          : `${String(status.adapter)}. Enter, Send click and form submission checks active. Attachments excluded.`;
  } catch {
    site.textContent = 'This page is unsupported, or needs reloading after extension installation.';
  }
}
void init().catch(() => {
  state.textContent = 'Settings unavailable';
  site.textContent = 'Reload the extension and try again.';
});
