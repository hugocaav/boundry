import { defaultSettings, loadSettings, saveSettings } from '../../src/settings';
import { parsePolicy } from '../../src/core/policy';
import '../../src/ui/shared.css';

const enabled = document.querySelector<HTMLInputElement>('#enabled')!;
const policy = document.querySelector<HTMLTextAreaElement>('#policy')!;
const status = document.querySelector<HTMLElement>('#status')!;
const save = document.querySelector<HTMLButtonElement>('#save')!;
save.disabled = true;
void loadSettings()
  .then((settings) => {
    enabled.checked = settings.enabled;
    policy.value = JSON.stringify(settings.policy, null, 2);
    save.disabled = false;
  })
  .catch(() => {
    status.textContent = 'Could not read settings. Reload before editing.';
    status.className = 'error';
  });
save.addEventListener('click', () => {
  void (async () => {
    try {
      if (policy.value.length > 32_000) throw new Error('Policy JSON is too large.');
      const parsed: unknown = JSON.parse(policy.value);
      await saveSettings({ enabled: enabled.checked, policy: parsePolicy(parsed) });
      status.className = '';
      status.textContent = 'Settings saved on this device.';
    } catch (error) {
      status.className = 'error';
      status.textContent =
        error instanceof SyntaxError
          ? 'Invalid JSON. Check commas, quotes and braces.'
          : error instanceof Error
            ? error.message
            : 'Settings could not be saved.';
    }
  })();
});
document.querySelector('#reset')!.addEventListener('click', () => {
  const defaults = defaultSettings();
  enabled.checked = defaults.enabled;
  policy.value = JSON.stringify(defaults.policy, null, 2);
  status.textContent = 'Defaults restored in the editor. Save to apply.';
});
