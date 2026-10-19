import { chromium } from '@playwright/test';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';

await mkdir('docs/screenshots', { recursive: true });
const extension = path.resolve('.output/chrome-mv3');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1440, height: 1150 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4173');
  await page.request.delete('http://127.0.0.1:4173/api/submissions');
  await page.screenshot({ path: 'docs/screenshots/demo-desktop.png', fullPage: true });
  await page.getByRole('button', { name: 'Customer SSN BLOCK' }).click();
  await page.locator('#prompt').press('Enter');
  await page.getByRole('dialog').waitFor();
  await page.screenshot({ path: 'docs/screenshots/warning-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'docs/screenshots/warning-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.screenshot({ path: 'docs/screenshots/demo-mobile.png', fullPage: true });
  console.log(
    'Captured real extension warning and local demo at desktop and mobile viewport sizes.',
  );
} finally {
  await context.close();
}
