import { test, expect, mountWorkspace, WORKSPACE_URL } from './fixtures';

const ssn = 'Customer SSN: 123-45-6789.';
const email = 'Draft a reply to alex@example.com.';
let rows: { text: string }[] = [];

test.beforeEach(async ({ context, page }) => {
  rows = await mountWorkspace(context);
  await page.goto(WORKSPACE_URL);
  await expect(page.locator('boundry-status')).toHaveText('Boundry active');
});

test('safe Enter sends exactly once', async ({ page }) => {
  await page.locator('#userInput').fill('Public synthetic question');
  await page.locator('#userInput').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
});

test('SSN blocks Send and repeated form submits', async ({ page }) => {
  await page.locator('#userInput').fill(ssn);
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
  for (let i = 0; i < 3; i++)
    await page.locator('form').evaluate((f: HTMLFormElement) => f.requestSubmit());
  expect(rows).toEqual([]);
});

test('unknown high entropy token blocks', async ({ page }) => {
  await page.locator('#userInput').fill('kR7mQ2vN9xL4pT8cW6yH3sD5');
  await page.locator('#userInput').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('possible secret');
  expect(rows).toEqual([]);
});

test('redaction waits for explicit send and transmitted body is sanitized', async ({ page }) => {
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/submissions'))
      bodies.push(r.postData() ?? '');
  });
  await page.locator('#userInput').fill(ssn);
  await page.locator('#userInput').press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(page.locator('#userInput')).toHaveValue('Customer SSN: [REDACTED_SSN].');
  expect(rows).toEqual([]);
  await page.locator('#userInput').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
  expect(bodies).toHaveLength(1);
  expect(JSON.parse(bodies[0]!).text).toBe('Customer SSN: [REDACTED_SSN].');
});

test('email approval lasts one attempt', async ({ page }) => {
  await page.locator('#userInput').fill(email);
  await page.locator('#userInput').press('Enter');
  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
  await page.waitForTimeout(800);
  await page.locator('#userInput').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(rows).toHaveLength(1);
});

test('changed text invalidates approval', async ({ page }) => {
  await page.locator('#userInput').fill(email);
  await page.locator('#userInput').press('Enter');
  // Exercise the stale action in the same turn as the mutation, before the observer
  // dismisses the invalid review.
  await page
    .getByRole('button', { name: 'Send anyway' })
    .evaluate((button: HTMLButtonElement, s) => {
      document.querySelector<HTMLTextAreaElement>('#userInput')!.value = s;
      button.click();
    }, ssn);
  expect(rows).toEqual([]);
  await page.locator('#userInput').press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
});

test('Shift Enter and IME do not submit', async ({ page }) => {
  await page.locator('#userInput').fill(ssn);
  await page.locator('#userInput').press('Shift+Enter');
  await page
    .locator('#userInput')
    .dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  expect(rows).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Escape keeps draft and repeated attempt blocks', async ({ page }) => {
  await page.locator('#userInput').fill(ssn);
  await page.locator('#userInput').press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('#userInput')).toBeFocused();
  await expect(page.locator('#userInput')).toHaveValue(ssn);
  await page.locator('#userInput').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(rows).toEqual([]);
});

test('empty and oversized input cannot send', async ({ page }) => {
  await page.locator('#userInput').press('Enter');
  expect(rows).toEqual([]);
  await page.locator('#userInput').fill('x'.repeat(100001));
  await page.locator('#userInput').press('Enter');
  await expect(page.getByRole('dialog')).toContainText('100,000');
  await expect(page.getByRole('button', { name: 'Redact draft' })).toHaveCount(0);
});

test('host mutation during redaction cannot send', async ({ page }) => {
  await page.locator('#userInput').evaluate((e: HTMLTextAreaElement) =>
    e.addEventListener('input', () => {
      if (e.value.includes('[REDACTED')) e.value = 'SSN 321-54-9876';
    }),
  );
  await page.locator('#userInput').fill(ssn);
  await page.locator('#userInput').press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(page.getByRole('dialog')).toContainText('editor did not confirm');
  expect(rows).toEqual([]);
});

test('policy prose and unregistered IDs still send', async ({ page }) => {
  await page.locator('#userInput').fill('Our password policy requires strong passwords. CUST-1042');
  await page.locator('#userInput').press('Enter');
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
  await page.locator('#userInput').fill(ssn);
  await page.locator('#userInput').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
});

test('no raw prompts in storage or external detector requests', async ({
  page,
  context,
  extensionId,
}) => {
  const external: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname !== 'copilot.microsoft.com') external.push(r.url());
  });
  await page.locator('#userInput').fill(ssn);
  await page.locator('#userInput').press('Enter');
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
  await page.locator('#userInput').fill(ssn);
  await page.locator('#userInput').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(rows).toEqual([]);
});

test('Enter outside composer never triggers checks', async ({ page }) => {
  await page.locator('#userInput').fill(ssn);
  await page.locator('h1').click();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(rows).toEqual([]);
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
