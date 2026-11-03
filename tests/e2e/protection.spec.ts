import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
const ssn = 'Customer SSN: 123-45-6789.';
const email = 'Draft a reply to alex@example.com.';
const rows = async (p: Page) => (await p.request.get('/api/submissions')).json();
test.beforeEach(async ({ page }) => {
  await page.request.delete('/api/submissions');
  await page.goto('/');
  await expect(page.locator('#scenarios button')).toHaveCount(6);
});
test('safe Enter sends exactly once', async ({ page }) => {
  await page.locator('#prompt').fill('Public synthetic question');
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
});
test('SSN blocks Send and repeated form submits', async ({ page }) => {
  await page.locator('#prompt').fill(ssn);
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
  for (let i = 0; i < 3; i++)
    await page.locator('form').evaluate((f: HTMLFormElement) => f.requestSubmit());
  expect(await rows(page)).toEqual([]);
});
test('unknown high entropy token blocks', async ({ page }) => {
  await page.locator('#prompt').fill('kR7mQ2vN9xL4pT8cW6yH3sD5');
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('possible secret');
  expect(await rows(page)).toEqual([]);
});
test('redaction waits for explicit send and transmitted body is sanitized', async ({ page }) => {
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/submissions'))
      bodies.push(r.postData() ?? '');
  });
  await page.locator('#prompt').fill(ssn);
  await page.locator('#prompt').press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(page.locator('#prompt')).toHaveValue('Customer SSN: [REDACTED_SSN].');
  expect(await rows(page)).toEqual([]);
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
  expect(bodies).toHaveLength(1);
  expect(JSON.parse(bodies[0]!).text).toBe('Customer SSN: [REDACTED_SSN].');
});
test('email approval lasts one attempt', async ({ page }) => {
  await page.locator('#prompt').fill(email);
  await page.locator('#prompt').press('Enter');
  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
  await page.waitForTimeout(800);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await rows(page)).toHaveLength(1);
});
test('changed text invalidates approval', async ({ page }) => {
  await page.locator('#prompt').fill(email);
  await page.locator('#prompt').press('Enter');
  // Exercise the stale action in the same turn as the mutation, before the observer
  // dismisses the invalid review. Waiting for a stable animated button would race that dismissal.
  await page
    .getByRole('button', { name: 'Send anyway' })
    .evaluate((button: HTMLButtonElement, s) => {
      document.querySelector<HTMLTextAreaElement>('#prompt')!.value = s;
      button.click();
    }, ssn);
  expect(await rows(page)).toEqual([]);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
});
test('Shift Enter and IME do not submit', async ({ page }) => {
  await page.locator('#prompt').fill(ssn);
  await page.locator('#prompt').press('Shift+Enter');
  await page
    .locator('#prompt')
    .dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  expect(await rows(page)).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('Escape keeps draft and repeated attempt blocks', async ({ page }) => {
  await page.locator('#prompt').fill(ssn);
  await page.locator('#prompt').press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('#prompt')).toBeFocused();
  await expect(page.locator('#prompt')).toHaveValue(ssn);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await rows(page)).toEqual([]);
});
test('empty and oversized input cannot send', async ({ page }) => {
  await page.locator('#prompt').press('Enter');
  expect(await rows(page)).toEqual([]);
  await page.locator('#prompt').fill('x'.repeat(100001));
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('100,000');
  await expect(page.getByRole('button', { name: 'Redact draft' })).toHaveCount(0);
});
test('host mutation during redaction cannot send', async ({ page }) => {
  await page.locator('#prompt').evaluate((e: HTMLTextAreaElement) =>
    e.addEventListener('input', () => {
      if (e.value.includes('[REDACTED')) e.value = 'SSN 321-54-9876';
    }),
  );
  await page.locator('#prompt').fill(ssn);
  await page.locator('#prompt').press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(page.getByRole('dialog')).toContainText('editor did not confirm');
  expect(await rows(page)).toEqual([]);
});
test('policy prose and unregistered IDs still send', async ({ page }) => {
  await page.locator('#prompt').fill('Our password policy requires strong passwords. CUST-1042');
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
});
test('settings offer fixed categories, company terms and explicit disable', async ({
  page,
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.locator('#enabled')).toBeEnabled();
  await expect(options.locator('#terms')).toBeEnabled();
  await options.locator('#enabled').uncheck();
  await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
  await page.locator('#prompt').fill(ssn);
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
});
test('no raw prompts in storage or external detector requests', async ({
  page,
  context,
  extensionId,
}) => {
  const external: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname !== '127.0.0.1') external.push(r.url());
  });
  await page.locator('#prompt').fill(ssn);
  await page.locator('#prompt').press('Enter');
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const stored = await options.evaluate(async () =>
    JSON.stringify(
      await (
        globalThis as unknown as {
          chrome: { storage: { local: { get: (k: null) => Promise<unknown> } } };
        }
      ).chrome.storage.local.get(null),
    ),
  );
  expect(stored).not.toContain('123-45-6789');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(
    '123-45-6789',
  );
  expect(external).toEqual([]);
});

test('invalid stored legacy config restores enabled blocking', async ({
  context,
  page,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.evaluate(async () => {
    await (
      globalThis as unknown as {
        chrome: { storage: { local: { set: (v: unknown) => Promise<void> } } };
      }
    ).chrome.storage.local.set({
      settings: { enabled: false, policy: { organization: 'Invalid', policies: { ssn: 'TYPO' } } },
    });
  });
  await page.reload();
  await page.locator('#prompt').fill(ssn);
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await rows(page)).toEqual([]);
});
test('Enter outside composer never triggers checks', async ({ page }) => {
  await page.locator('#prompt').fill(ssn);
  await page.locator('h1').click();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await rows(page)).toEqual([]);
});

test('popup groups every category under Block or Review without old organization rules', async ({
  context,
  extensionId,
}) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.locator('.rule')).toHaveCount(2);
  await expect(popup.locator('.rule').first()).toHaveText(
    'Social Security number · Tokens & API keys · Passwords · Private keys · Payment cardsBlock',
  );
  await expect(popup.locator('.rule').last()).toHaveText(
    'Email addresses · Phone numbers · Company termsReview',
  );
  await expect(popup.locator('.rules')).not.toContainText('Organization rules');
  await expect(popup.locator('body')).not.toContainText('Â');
});
