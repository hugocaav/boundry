import { chromium } from '@playwright/test';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

// Fresh profile only. Never automates login or bypasses an access challenge.
const extension = path.resolve('.output/chrome-mv3');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const report: Record<string, unknown> = {
  attemptedAt: new Date().toISOString(),
  origin: 'https://chatgpt.com',
  authenticated: false,
  passed: false,
};
try {
  const page = await context.newPage();
  await page.goto('https://chatgpt.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const composer = page.locator(
    '#prompt-textarea, [data-composer-body] .ProseMirror[role="textbox"][contenteditable="true"]',
  );
  const found = await composer
    .waitFor({ state: 'visible', timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  report.title = await page.title();
  report.composerFound = found;
  if (!found)
    report.limitation =
      'No recognized composer available in the unauthenticated fresh browser. Real-provider interception has not been verified. No access restrictions were bypassed.';
  else {
    // Only synthetic SSN fixture. Does not attempt safe/actual provider sends.
    await composer.fill('Customer SSN: 123-45-6789.');
    const transmissions: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/(?:backend-api|api)\//.test(new URL(r.url()).pathname))
        transmissions.push(new URL(r.url()).pathname);
    });
    await composer.press('Enter');
    const warned = await page
      .getByRole('dialog')
      .filter({ hasText: 'SUBMISSION BLOCKED' })
      .waitFor({ timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    report.blockDialog = warned;
    report.providerPostPaths = transmissions;
    report.passed = warned && transmissions.length === 0;
    report.limitation =
      'Fresh unauthenticated browser only; no claim about authenticated send, redaction synchronization, attachments or alternate provider flows.';
  }
} catch (error) {
  report.limitation =
    error instanceof Error ? error.message.split('\n')[0] : 'Browser navigation failed.';
} finally {
  await context.close();
}
await mkdir('docs/results', { recursive: true });
await writeFile('docs/results/chatgpt-probe.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
