import { test, expect } from './fixtures';
import { writeFile } from 'node:fs/promises';

test('the actual toolbar popup opens at 360px with no scrollbars', async ({
  context,
  page,
  extensionId,
}) => {
  await page.goto('/');
  await expect(page.locator('boundry-status')).toHaveText('Boundry active');
  const worker = context.serviceWorkers()[0]!;
  await worker.evaluate(() =>
    (
      globalThis as unknown as {
        chrome: { storage: { local: { set: (value: unknown) => Promise<void> } } };
      }
    ).chrome.storage.local.set({ language: 'es' }),
  );
  const session = await context.newCDPSession(page);
  await worker.evaluate(() =>
    (
      globalThis as unknown as { chrome: { action: { openPopup: () => Promise<void> } } }
    ).chrome.action.openPopup(),
  );
  const { targetInfos } = await session.send('Target.getTargets');
  const target = targetInfos.find(
    (item) => item.url === `chrome-extension://${extensionId}/popup.html`,
  )!;
  expect(target).toBeDefined();
  const { sessionId } = await session.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: false,
  });
  let id = 0;
  const command = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    const request = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.off('Target.receivedMessageFromTarget', listener);
        reject(new Error('Popup target timed out'));
      }, 5000);
      const listener = (event: { sessionId: string; message: string }) => {
        const message = JSON.parse(event.message);
        if (event.sessionId !== sessionId || message.id !== request) return;
        clearTimeout(timer);
        session.off('Target.receivedMessageFromTarget', listener);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      };
      session.on('Target.receivedMessageFromTarget', listener);
      void session
        .send('Target.sendMessageToTarget', {
          sessionId,
          message: JSON.stringify({ id: request, method, params }),
        })
        .catch(reject);
    });
  };
  const evaluate = async <T = unknown>(expression: string): Promise<T> =>
    (
      await command<{ result: { value: T } }>('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      })
    ).result.value;
  await expect
    .poll(() => evaluate("document.querySelector('#state')?.textContent"))
    .toBe('Protection Active');
  await evaluate('document.fonts.ready.then(() => true)');
  const metrics = await evaluate<{
    width: number;
    height: number;
    scrollWidth: number;
    scrollHeight: number;
    lang: string;
  }>(
    '({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight,lang:document.documentElement.lang})',
  );
  expect(metrics.width).toBe(360);
  expect(metrics.scrollWidth).toBe(360);
  expect(metrics.height).toBeLessThan(500);
  expect(metrics.scrollHeight).toBe(metrics.height);
  expect(metrics.lang).toBe('en');
  const screenshot = await command<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  await writeFile('docs/results/ui-toolbar-en.png', Buffer.from(screenshot.data, 'base64'));
  await evaluate("document.querySelector('#settings').click()");
  expect(await evaluate('innerWidth')).toBe(360);
  expect(await evaluate('innerHeight')).toBe(metrics.height);
  await session.detach();
});

test('settings stay inside the compact popup and each opening defaults to English', async ({
  context,
  extensionId,
}) => {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 560 });
  const url = `chrome-extension://${extensionId}/popup.html`;
  await popup.goto(url);
  await expect(popup.locator('#state')).toHaveText('Unavailable here');
  const pages = context.pages().length;
  await popup.getByRole('button', { name: 'Español', exact: true }).click();
  await expect(popup.locator('html')).toHaveAttribute('lang', 'es');
  const before = await popup.locator('.panel').boundingBox();
  await popup.locator('#settings').click();
  await expect(popup.getByRole('switch')).toBeEnabled();
  await expect(popup.locator('#settings-title')).toBeFocused();
  expect(popup.url()).toBe(url);
  expect(context.pages()).toHaveLength(pages);
  const after = await popup.locator('.panel').boundingBox();
  expect(after?.width).toBe(360);
  expect(after?.height).toBe(before?.height);
  await popup.getByRole('switch').uncheck();
  await expect(popup.locator('#status')).toHaveText('Ajustes guardados en este dispositivo.');
  await popup.locator('#back').click();
  await expect(popup.locator('#settings')).toBeFocused();
  await expect(popup.locator('#state')).toHaveText('Protección pausada');
  await popup.reload();
  await expect(popup.locator('html')).toHaveAttribute('lang', 'en');
  await expect(popup.getByRole('button', { name: 'English', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(popup.locator('#state')).toHaveText('Protection paused');
  await expect(popup.locator('.state-label, .status-dot, #section-label')).toHaveCount(0);
  await popup.getByRole('button', { name: 'Español', exact: true }).click();
  await expect(popup.locator('footer, .brand, .mark')).toHaveCount(0);
  await popup.evaluate(() => document.fonts.ready);
  expect(await popup.evaluate(() => document.fonts.check('13px "DM Sans"'))).toBe(true);
  expect(await popup.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await popup.locator('.panel').screenshot({ path: 'docs/results/ui-popup-es.png' });
  await popup.locator('#settings').click();
  await popup.getByRole('switch').check();
  await expect(popup.locator('#status')).toHaveText('Ajustes guardados en este dispositivo.');
  await expect(popup.getByRole('switch')).toBeEnabled();
  await popup.locator('.panel').screenshot({ path: 'docs/results/ui-settings-es.png' });
});

test('language synchronizes across tabs without dismissing or bypassing a review', async ({
  context,
  page,
  extensionId,
}) => {
  await page.request.delete('/api/submissions');
  await page.goto('/');
  await page.locator('#prompt').fill('SSN 123-45-6789');
  await page.locator('#prompt').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByRole('button', { name: 'Español', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('ENVÍO BLOQUEADO');
  await expect(page.locator('boundry-status')).toHaveText('Boundry review');
  await expect(page.locator('boundry-status button')).toHaveCount(0);
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Enviar de todos modos' }),
  ).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'English', exact: true }).click();
  await expect(options.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('dialog')).toContainText('SUBMISSION BLOCKED');
  await page.getByRole('dialog').getByRole('button', { name: 'Español', exact: true }).click();
  await page.addStyleTag({ content: '::selection { color: white; background: #f8fbfc; }' });
  await page.bringToFront();
  await page.getByRole('dialog').evaluate((dialog) => {
    const range = document.createRange();
    range.selectNodeContents(dialog);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const selectionStyle = await page
    .getByRole('dialog')
    .locator('h2')
    .evaluate((node) => ({
      color: getComputedStyle(node, '::selection').color,
      background: getComputedStyle(node, '::selection').backgroundColor,
    }));
  expect(selectionStyle).toEqual({ color: 'rgb(255, 255, 255)', background: 'rgb(0, 103, 126)' });
  await page.getByRole('dialog').screenshot({ path: 'docs/results/ui-selection-es.png' });
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.getByRole('dialog').screenshot({ path: 'docs/results/ui-warning-es.png' });
  await page.getByRole('button', { name: 'Ocultar datos', exact: true }).click();
  await expect(page.locator('#prompt')).toHaveValue('SSN [REDACTED_SSN]');
  await expect(page.locator('[data-boundry-notice]')).toHaveText(
    'Datos ocultos. Revisa antes de enviar.',
  );
  await expect(page.locator('#submissions li')).toHaveCount(0);
  await options.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.locator('[data-boundry-notice]')).toHaveText(
    'Redacted. Review before sending.',
  );
});

test('failed settings writes restore the switch and report the error', async ({
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.getByRole('switch')).toBeEnabled();
  await options.evaluate(() => {
    const api = (
      globalThis as unknown as { chrome: { storage: { local: { set: () => Promise<void> } } } }
    ).chrome;
    api.storage.local.set = () => Promise.reject(new Error('Simulated storage failure'));
  });
  await options.getByRole('switch').click();
  await expect(options.locator('#status')).toHaveText('Could not save. Try again.');
  await expect(options.getByRole('switch')).toBeChecked();
  await expect(options.getByRole('switch')).toBeEnabled();
  await options.getByRole('button', { name: 'Español', exact: true }).click();
  await expect(options.getByRole('alert')).toHaveText('Could not save. Try again.');
  await expect(options.locator('html')).toHaveAttribute('lang', 'en');
});

test('reduced motion removes transitions and the popup cannot collapse to a narrow viewport', async ({
  context,
  extensionId,
}) => {
  const popup = await context.newPage();
  await popup.emulateMedia({ reducedMotion: 'reduce' });
  await popup.setViewportSize({ width: 320, height: 600 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.getByRole('button', { name: 'Español', exact: true }).click();
  await popup.locator('#settings').click();
  await expect(popup.getByRole('switch')).toBeEnabled();
  expect(
    await popup
      .locator('#preferences')
      .evaluate((node) => getComputedStyle(node).transitionDuration),
  ).toBe('0s');
  expect(await popup.evaluate(() => document.documentElement.getBoundingClientRect().width)).toBe(
    360,
  );
  expect(await popup.locator('.panel').evaluate((el) => el.getBoundingClientRect().width)).toBe(
    360,
  );
  const selection = await popup.locator('#settings-title').evaluate((el) => ({
    color: getComputedStyle(el, '::selection').color,
    background: getComputedStyle(el, '::selection').backgroundColor,
  }));
  expect(selection).toEqual({ color: 'rgb(255, 255, 255)', background: 'rgb(0, 103, 126)' });
});
