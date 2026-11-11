import { test as base, chromium, type BrowserContext } from '@playwright/test';
import path from 'node:path';
export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  context: async ({}, use) => {
    // BOUNDRY_EXTENSION points at another build, e.g. to show a regression test failing on it.
    const extension = path.resolve(process.env.BOUNDRY_EXTENSION ?? '.output/chrome-mv3');
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !process.env.HEADED,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(new URL(worker.url()).host);
  },
});
export { expect } from '@playwright/test';
