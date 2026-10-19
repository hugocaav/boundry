import { test, expect, chromium } from '@playwright/test';
import path from 'node:path';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { DEFAULT_POLICY } from '../../src/core/policy';

test('policy survives a full browser shutdown and restart with the same profile', async () => {
  const extension = path.resolve('.output/chrome-mv3');
  // Chromium's LevelDB storage fails under deeply nested Windows profile paths.
  // Keep this synthetic-only persistent profile in the short, ignored scratch directory.
  await mkdir('work', { recursive: true });
  const profile = await mkdtemp(path.resolve('work/persist-'));
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
  const first = await launch();
  try {
    const worker = first.serviceWorkers()[0] ?? (await first.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).host;
    const options = await first.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    await expect(options.locator('#save')).toBeEnabled();
    await options.locator('#policy').fill(
      JSON.stringify({
        ...DEFAULT_POLICY,
        organization: 'Restart verification',
        policies: { ...DEFAULT_POLICY.policies, email: 'BLOCK' },
      }),
    );
    await options.locator('#save').click();
    await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
  } finally {
    await first.close();
  }
  const second = await launch();
  try {
    const worker = second.serviceWorkers()[0] ?? (await second.waitForEvent('serviceworker'));
    const options = await second.newPage();
    await options.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    await expect(options.locator('#save')).toBeEnabled();
    expect(JSON.parse(await options.locator('#policy').inputValue())).toMatchObject({
      organization: 'Restart verification',
      policies: { email: 'BLOCK' },
    });
    const demo = await second.newPage();
    await demo.request.delete('http://127.0.0.1:4173/api/submissions');
    await demo.goto('http://127.0.0.1:4173');
    await demo.locator('#prompt').fill('Email alex@example.com');
    await demo.locator('#prompt').press('Enter');
    await expect(demo.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
    expect(await (await demo.request.get('http://127.0.0.1:4173/api/submissions')).json()).toEqual(
      [],
    );
  } finally {
    await second.close();
  }
});
