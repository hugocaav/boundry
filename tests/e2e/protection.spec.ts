import { test, expect } from './fixtures';
import { scenarios } from '../../demo/scenarios';
import { DEFAULT_POLICY } from '../../src/core/policy';
import type { Page } from '@playwright/test';

async function rows(page: Page): Promise<unknown[]> {
  return page.request.get('/api/submissions').then((r) => r.json());
}
test.beforeEach(async ({ page }) => {
  await page.request.delete('/api/submissions');
  await page.goto('/');
  await expect(page.locator('#scenarios button')).toHaveCount(8);
});
test('actual extension permits safe Enter submission', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[0].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
  expect(await rows(page)).toHaveLength(1);
});
test('SSN Send click stops before any receiver request', async ({ page }) => {
  let requests = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/api/submissions') && r.method() === 'POST') requests++;
  });
  await page.locator('#prompt').fill(scenarios[1].text);
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
  expect(requests).toBe(0);
  expect(await rows(page)).toEqual([]);
});
test('synthetic credential blocks Enter', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[2].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await rows(page)).toEqual([]);
});
test('redacts SSN and rechecks before sending sanitized text', async ({ page }) => {
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/submissions') && r.method() === 'POST')
      bodies.push(r.postData() ?? '');
  });
  await page.locator('#prompt').fill(scenarios[1].text);
  await page.locator('#prompt').press('Enter');
  await page.getByRole('button', { name: 'Redact & continue' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toContain('[REDACTED_SSN]');
  expect(bodies[0]).not.toContain('123-45-6789');
  await expect(page.locator('#prompt')).toHaveValue('Customer SSN: [REDACTED_SSN].');
});
test('customer identifier requires redaction and has no generic bypass', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[3].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByText('REDACTION REQUIRED', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Redact & continue' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
});
test('password-policy context is allowed without warning', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[4].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('multiple findings are all redacted before receiver sees request', async ({ page }) => {
  let body = '';
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/submissions')) body = r.postData() ?? '';
  });
  await page.locator('#prompt').fill(scenarios[5].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(3);
  await page.getByRole('button', { name: 'Redact & continue' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
  for (const sensitive of ['123-45-6789', 'alex@example.com', 'ClinicDemoOnly123'])
    expect(body).not.toContain(sensitive);
});
test('email warning permits explicit one-time consent and warns on next attempt', async ({
  page,
}) => {
  await page.locator('#prompt').fill(scenarios[6].text);
  await page.locator('#prompt').press('Enter');
  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await rows(page)).toHaveLength(1);
});
test('repeated Enter, click and requestSubmit attempts cannot bypass block', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[1].text);
  await page.locator('#prompt').press('Enter');
  for (let i = 0; i < 4; i++)
    await page.locator('#composer-form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await rows(page)).toEqual([]);
});
test('contenteditable replacement is protected and redaction sends only sanitized content', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Use contenteditable composer' }).click();
  await page.locator('#prompt').fill(scenarios[1].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await rows(page)).toEqual([]);
  await page.getByRole('button', { name: 'Redact & continue' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
  await expect(page.locator('#prompt')).toHaveText('Customer SSN: [REDACTED_SSN].');
});
test('Shift Enter inserts a newline and does not send', async ({ page }) => {
  await page.locator('#prompt').fill('Public question');
  await page.locator('#prompt').press('Shift+Enter');
  expect(await rows(page)).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('IME composing Enter is not treated as a send attempt', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[1].text);
  await page
    .locator('#prompt')
    .dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  expect(await rows(page)).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('newly introduced blocking text invalidates an email consent', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[6].text);
  await page.locator('#prompt').press('Enter');
  await page.locator('#prompt').evaluate((el: HTMLTextAreaElement, text) => {
    el.value = text;
  }, scenarios[1].text);
  await page.getByRole('button', { name: 'Send anyway' }).click();
  expect(await rows(page)).toEqual([]);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
});
test('oversized prompt blocks without a redaction bypass', async ({ page }) => {
  await page.locator('#prompt').fill('x'.repeat(100_001));
  await page.locator('#prompt').press('Enter');
  await expect(page.getByText('This prompt could not be checked')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Redact & continue' })).toHaveCount(0);
  expect(await rows(page)).toEqual([]);
});
test('dialog is keyboard accessible and Escape returns focus', async ({ page }) => {
  await page.locator('#prompt').fill(scenarios[1].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#prompt')).toBeFocused();
});
test('settings page validates JSON and updates active policy', async ({
  page,
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.locator('#save')).toBeEnabled();
  await options.locator('#policy').fill('{');
  await options.locator('#save').click();
  await expect(options.locator('#status')).toHaveText(/Invalid JSON/);
  await options.locator('#policy').fill(
    JSON.stringify({
      ...DEFAULT_POLICY,
      organization: 'Clinic Test',
      policies: { ...DEFAULT_POLICY.policies, email: 'BLOCK' },
    }),
  );
  await options.locator('#save').click();
  await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
  await options.close();
  await page.locator('#prompt').fill(scenarios[6].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  expect(await rows(page)).toEqual([]);
});
test('disabling protection is explicit and allows unscanned synthetic sends', async ({
  page,
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.locator('#save')).toBeEnabled();
  await options.locator('#enabled').uncheck();
  await options.locator('#save').click();
  await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
  await options.close();
  await page.locator('#prompt').fill(scenarios[1].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
});
test('no raw prompts persist in extension storage or demo browser storage', async ({
  page,
  context,
  extensionId,
}) => {
  await page.locator('#prompt').fill(scenarios[1].text);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const stored = await options.evaluate(async () => {
    return JSON.stringify(
      await (
        globalThis as unknown as {
          chrome: { storage: { local: { get: (key: null) => Promise<unknown> } } };
        }
      ).chrome.storage.local.get(null),
    );
  });
  expect(stored).not.toContain('123-45-6789');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).toBe(
    '{}',
  );
});
test('popup opens with categories and policy', async ({ context, extensionId }) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.locator('#state')).toHaveText('Protection enabled');
  await expect(popup.locator('#organization')).toHaveText('Demo Organization');
});
