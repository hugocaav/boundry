import { test, expect, chromium } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { mountWorkspace, WORKSPACE_URL } from './fixtures';

test('activation persists across full restart and fixed profile returns when enabled', async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'boundry-persist-'));
  const extension = path.resolve('.output/chrome-mv3');
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
  try {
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
      await mountWorkspace(second);
      const workspace = await second.newPage();
      await workspace.goto(WORKSPACE_URL);
      await workspace.locator('#userInput').fill('SSN 123-45-6789');
      await workspace.locator('#userInput').press('Enter');
      await expect(workspace.getByRole('dialog')).toBeVisible();
    } finally {
      await second.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
