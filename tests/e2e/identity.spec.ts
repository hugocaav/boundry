// Attachment approval must follow the identity of what Boundry delivered, not counts and timing.
// A Gemini-shaped composer whose attachment chips carry the file name; it can add an attachment
// that never passes through file events ("Add from Drive"), swap one attachment for another in a
// single DOM update, and grow a second Send-like button. Synthetic data only.
import { test, expect } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';

const provider = `<!doctype html><html><body>
<div class="input-area"><fieldset class="input-area-fieldset"><div class="text-input-field">
<div id="previews"></div>
<rich-textarea><div class="ql-editor textarea" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"><p><br></p></div></rich-textarea>
<div class="trailing"><input type="file" id="file" multiple><button id="cloud" type="button">Add from Drive</button><button aria-label="Send message">Send</button></div>
</div></fieldset></div>
<script>
const editor = document.querySelector('[role=textbox]'), previews = document.querySelector('#previews');
const chip = (name) => {
  const el = document.createElement('uploader-file-preview');
  el.dataset.name = name;
  el.append(name + ' ');
  const remove = document.createElement('button');
  remove.type = 'button'; remove.textContent = 'x'; remove.title = 'remove ' + name;
  remove.addEventListener('click', () => el.remove());
  el.append(remove);
  return el;
};
const input = document.querySelector('#file');
input.addEventListener('change', () => { for (const f of input.files) previews.append(chip(f.name)); });
document.querySelector('#cloud').addEventListener('click', () => previews.append(chip('drive-document.pdf')));
window.swap = (name) => previews.firstElementChild.replaceWith(chip(name)); // one DOM update
const send = () => {
  const text = editor.innerText.trim();
  const files = [...previews.children].map((c) => c.dataset.name);
  if (!text && !files.length) return;
  fetch('/_/model', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, files }) });
  editor.innerHTML = '<p><br></p>';
  previews.replaceChildren();
};
document.addEventListener('click', (e) => { if (e.target.closest('[aria-label="Send message"]')) send(); });
editor.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send(); } });
</script></body></html>`;

type Sent = { text: string; files: string[] };
async function site(context: BrowserContext) {
  const sends: Sent[] = [];
  await context.route('https://gemini.google.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/_/model') {
      sends.push(JSON.parse(route.request().postData()!));
      await route.fulfill({ status: 200, body: '{}', contentType: 'application/json' });
    } else await route.fulfill({ status: 200, body: provider, contentType: 'text/html' });
  });
  return sends;
}
const box = (p: Page) => p.getByRole('textbox', { name: 'Enter a prompt for Gemini' });
const chips = (p: Page) => p.locator('uploader-file-preview');
const UNCHECKED = 'was not checked by Boundry';
const attach = async (p: Page, name = 'notes.txt') => {
  await p
    .locator('#file')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('Agenda: kickoff') });
  await expect(chips(p).filter({ hasText: name })).toHaveCount(1);
};

test('an unknown attachment added right after a delivery is not approved by the count window', async ({
  context,
  page,
}) => {
  const sends = await site(context);
  await page.goto('https://gemini.google.com/app');
  await attach(page);
  await page.locator('#cloud').click(); // within the old 1.5 s "still appearing" window
  await expect(chips(page)).toHaveCount(2);
  await box(page).fill('Summarize these');
  await box(page).press('Enter');
  await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
  expect(sends).toEqual([]);
});

test('swapping the approved file for an unknown one in a single update is not approved', async ({
  context,
  page,
}) => {
  const sends = await site(context);
  await page.goto('https://gemini.google.com/app');
  await attach(page);
  await page.waitForTimeout(2200);
  await page.evaluate(() =>
    (window as unknown as { swap(n: string): void }).swap('drive-document.pdf'),
  );
  await expect(chips(page)).toHaveCount(1); // same count as approved
  await box(page).fill('Summarize this');
  await box(page).press('Enter');
  await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
  expect(sends).toEqual([]);
});

test('an ambiguous Send button still checks attachments', async ({ context, page }) => {
  const sends = await site(context);
  await page.goto('https://gemini.google.com/app');
  await page.locator('.trailing').evaluate((el) => {
    const twin = document.createElement('button');
    twin.setAttribute('aria-label', 'Send message');
    twin.textContent = 'Send (variant)';
    el.append(twin);
  });
  await page.locator('#cloud').click();
  await box(page).fill('Explain hashing');
  await page.getByRole('button', { name: 'Send message' }).first().click();
  await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
  expect(sends).toEqual([]);
});

test('approved files still send: delivered, removed and re-added, several at once', async ({
  context,
  page,
}) => {
  const sends = await site(context);
  await page.goto('https://gemini.google.com/app');
  await page.locator('#file').setInputFiles([
    { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('Agenda A') },
    { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('Agenda B') },
  ]);
  await expect(chips(page)).toHaveCount(2);
  await page.getByTitle('remove a.txt').click();
  await attach(page, 'c.txt');
  await box(page).fill('Compare');
  await box(page).press('Enter');
  await expect.poll(() => sends).toEqual([{ text: 'Compare', files: ['b.txt', 'c.txt'] }]);
});

test('a same-named unchecked attachment arriving with the delivered one is never approved', async ({
  context,
  page,
}) => {
  const sends = await site(context);
  await page.goto('https://gemini.google.com/app');
  // In the same DOM update as the delivered chip, a "Drive" chip with the same name lands first.
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('#file')!;
    input.addEventListener('change', () => {
      const twin = document.querySelector('uploader-file-preview')!.cloneNode(true) as Element;
      twin.querySelector('button')!.title = 'remove drive copy';
      twin.querySelector('button')!.addEventListener('click', () => twin.remove());
      document.querySelector('#previews')!.prepend(twin);
    });
  });
  await page
    .locator('#file')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Agenda') });
  await expect(chips(page)).toHaveCount(2);
  await box(page).fill('Summarize');
  await box(page).press('Enter');
  await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
  await page.keyboard.press('Escape');
  // Removing the delivered chip must not leave the unchecked twin approved under its name.
  await page.getByTitle('remove notes.txt').click();
  await expect(chips(page)).toHaveCount(1);
  await box(page).press('Enter');
  await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
  expect(sends).toEqual([]);
});

test('an indicator that names no delivered file blocks, with an explanation', async ({
  context,
  page,
}) => {
  const sends = await site(context);
  await page.goto('https://gemini.google.com/app');
  await attach(page);
  // The site re-renders the chip without its name: its identity can no longer be established.
  await page.evaluate(() => {
    const c = document.querySelector('uploader-file-preview')!;
    c.firstChild!.textContent = 'Attachment ';
  });
  await box(page).fill('Summarize');
  await box(page).press('Enter');
  await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
  expect(sends).toEqual([]);
});
