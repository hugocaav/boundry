import { test as base, chromium, type BrowserContext } from '@playwright/test';
import path from 'node:path';

export const WORKSPACE_URL = 'https://copilot.microsoft.com/';

const WORKSPACE_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>AI Workspace</title></head>
  <body>
    <h1>AI Workspace</h1>
    <form id="composer-form">
      <textarea id="userInput" data-testid="composer-input" rows="5"></textarea>
      <button type="submit" data-testid="submit-button">Send message</button>
    </form>
    <ul id="submissions"></ul>
    <script>
      const form = document.querySelector('#composer-form');
      const input = document.querySelector('#userInput');
      const list = document.querySelector('#submissions');
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        form.requestSubmit();
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        await fetch('/api/submissions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        const li = document.createElement('li');
        li.textContent = text;
        list.append(li);
      });
    </script>
  </body>
</html>`;

export async function mountWorkspace(context: BrowserContext): Promise<{ text: string }[]> {
  const submissions: { text: string }[] = [];
  await context.route('https://copilot.microsoft.com/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/submissions') {
      if (req.method() === 'POST') {
        submissions.push(JSON.parse(req.postData() ?? '{}') as { text: string });
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true }),
        });
      }
      if (req.method() === 'DELETE') {
        submissions.length = 0;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(submissions),
      });
    }
    return route.fulfill({ status: 200, contentType: 'text/html', body: WORKSPACE_HTML });
  });
  return submissions;
}

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  context: async ({}, use) => {
    // BOUNDRY_EXTENSION points at another build, e.g. to verify a regression test fails on it.
    const extension = path.resolve(process.env.BOUNDRY_EXTENSION ?? '.output/chrome-mv3');
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !process.env.HEADED,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    // Wait for the extension to finish registering before the first navigation.
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await worker.evaluate(async () => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { managed: { get(): Promise<unknown> } } };
      };
      await chrome.storage.managed.get();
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
