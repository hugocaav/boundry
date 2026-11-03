import { test, expect, chromium } from '@playwright/test';
import path from 'node:path';
import { mkdir, mkdtemp } from 'node:fs/promises';
test('activation persists across full restart and fixed profile returns when enabled', async () => {
  await mkdir('work', { recursive: true });
  const profile = await mkdtemp(path.resolve('work/persist-'));
  const extension = path.resolve('.output/chrome-mv3');
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
  const first = await launch();
  try {
    const worker = first.serviceWorkers()[0] ?? (await first.waitForEvent('serviceworker'));
    const options = await first.newPage();
    await options.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    await expect(options.locator('#enabled')).toBeEnabled();
    await options.locator('#enabled').uncheck();
    await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
  } finally {
    await first.close();
  }
  const second = await launch();
  try {
    const worker = second.serviceWorkers()[0] ?? (await second.waitForEvent('serviceworker'));
    const options = await second.newPage();
    await options.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    await expect(options.locator('#enabled')).toBeEnabled();
    await expect(options.locator('#enabled')).not.toBeChecked();
    await options.locator('#enabled').check();
    await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
    const demo = await second.newPage();
    await demo.goto('http://127.0.0.1:4173');
    await demo.locator('#prompt').fill('SSN 123-45-6789');
    await demo.locator('#prompt').press('Enter');
    await expect(demo.getByRole('dialog')).toBeVisible();
  } finally {
    await second.close();
  }
});
