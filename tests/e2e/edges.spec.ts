import { test, expect } from './fixtures';
import { DEFAULT_POLICY } from '../../src/core/policy';

test.beforeEach(async ({ page }) => {
  await page.request.delete('/api/submissions');
  await page.goto('/');
});

test('remaining blocking findings after redaction prevent automatic send', async ({
  page,
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.locator('#save')).toBeEnabled();
  await options.locator('#policy').fill(
    JSON.stringify({
      ...DEFAULT_POLICY,
      policies: { ...DEFAULT_POLICY.policies, confidential: 'BLOCK' },
      organizationRules: [
        ...DEFAULT_POLICY.organizationRules,
        {
          id: 'placeholder-policy',
          kind: 'literal',
          type: 'confidential',
          value: 'REDACTED_SSN',
        },
      ],
    }),
  );
  await options.locator('#save').click();
  await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
  await options.close();
  await page.locator('#prompt').fill('SSN: 123-45-6789');
  await page.locator('#prompt').press('Enter');
  await page.getByRole('button', { name: 'Redact & continue' }).click();
  await expect(page.locator('#prompt')).toHaveValue('SSN: [REDACTED_SSN]');
  await page.locator('#prompt').press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  expect(await (await page.request.get('/api/submissions')).json()).toEqual([]);
});
test('host input mutation during redaction cannot transmit newly inserted sensitive content', async ({
  page,
}) => {
  await page.locator('#prompt').evaluate((el: HTMLTextAreaElement) =>
    el.addEventListener('input', () => {
      if (el.value.includes('[REDACTED')) el.value = 'SSN: 321-54-9876';
    }),
  );
  await page.locator('#prompt').fill('SSN: 123-45-6789');
  await page.locator('#prompt').press('Enter');
  await page.getByRole('button', { name: 'Redact & continue' }).click();
  await expect(page.locator('#prompt')).toHaveValue('SSN: 321-54-9876');
  expect(await (await page.request.get('/api/submissions')).json()).toEqual([]);
});
test('navigation and form replacement retain capture protection', async ({ page }) => {
  await page.evaluate(() => history.pushState({}, '', '/conversation/synthetic'));
  await page.locator('#composer-form').evaluate((form) => form.replaceWith(form.cloneNode(true)));
  await page.locator('#prompt').fill('SSN: 123-45-6789');
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await (await page.request.get('/api/submissions')).json()).toEqual([]);
});
test('invalid stored settings restore enabled defaults rather than disabling checks', async ({
  page,
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.evaluate(async () => {
    const api = (
      globalThis as unknown as {
        chrome: { storage: { local: { set: (value: unknown) => Promise<void> } } };
      }
    ).chrome;
    await api.storage.local.set({
      settings: { enabled: false, policy: { organization: 'Invalid', policies: { ssn: 'TYPO' } } },
    });
  });
  await options.close();
  await page.reload();
  await page.locator('#prompt').fill('SSN: 123-45-6789');
  await page.locator('#prompt').press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  expect(await (await page.request.get('/api/submissions')).json()).toEqual([]);
});
test('detector and dialog make no third-party page requests', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname !== '127.0.0.1') external.push(r.url());
  });
  await page.locator('#prompt').fill('SSN: 123-45-6789');
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Redact & continue' }).click();
  await expect(page.locator('#submissions li')).toHaveCount(1);
  expect(external).toEqual([]);
});
test('unprotected demo really accepts synthetic sensitive data', async ({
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
  await page.locator('#prompt').fill('SSN: 123-45-6789');
  await page.locator('#prompt').press('Enter');
  await expect(page.locator('#submissions li')).toHaveCount(1);
});
