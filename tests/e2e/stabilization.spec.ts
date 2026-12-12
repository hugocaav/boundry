// Browser regressions for the 0.4.4 stabilization review, on a modeled provider page with the
// real built extension. Every test asserts what the page's handlers received (window.seen), what
// reached the upload endpoint, and what was actually sent. Synthetic data only.
import { test, expect } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { makeDocx, para } from '../fixtures/files';

// Gemini-shaped composer that uploads on selection, shows one indicator per attachment (with a
// remove button), can add an attachment through a "cloud" button that never passes through file
// events, and sends the message text plus the names of whatever is attached.
const provider = `<!doctype html><html><body>
<div class="input-area"><fieldset class="input-area-fieldset"><div class="text-input-field">
<div id="previews"></div>
<rich-textarea><div class="ql-editor textarea" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"><p><br></p></div></rich-textarea>
<div class="trailing"><input type="file" id="file" multiple><button id="cloud" type="button">Add from Drive</button><button aria-label="Send message">Send</button></div>
</div></fieldset></div>
<script>
window.seen = [];
const editor = document.querySelector('[role=textbox]'), send = document.querySelector('[aria-label="Send message"]'), previews = document.querySelector('#previews');
const chip = (name) => {
  const el = document.createElement('uploader-file-preview');
  el.dataset.name = name;
  el.append(name + ' ');
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = 'x';
  remove.title = 'remove ' + name;
  remove.addEventListener('click', () => el.remove());
  el.append(remove);
  previews.append(el);
};
const input = document.querySelector('#file');
input.addEventListener('change', () => {
  for (const f of input.files) {
    window.seen.push(f.name);
    chip(f.name);
    fetch('/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
  }
});
document.querySelector('#cloud').addEventListener('click', () => chip('drive-document.pdf'));
editor.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send.click(); } });
send.addEventListener('click', async () => {
  const text = editor.innerText.trim();
  const files = [...previews.children].map((c) => c.dataset.name);
  if (!text && !files.length) return;
  await fetch('/_/model', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, files }) });
  editor.innerHTML = '<p><br></p>';
  previews.replaceChildren();
});
</script></body></html>`;

type Upload = { name: string; body: Buffer };
type Sent = { text: string; files: string[] };
async function site(context: BrowserContext) {
  const uploads: Upload[] = [];
  const sends: Sent[] = [];
  await context.route('https://gemini.google.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/upload') {
      uploads.push({
        name: url.searchParams.get('name')!,
        body: route.request().postDataBuffer()!,
      });
      await route.fulfill({ status: 200, body: '{}' });
    } else if (url.pathname === '/_/model') {
      sends.push(JSON.parse(route.request().postData()!));
      await route.fulfill({ status: 200, body: '{}', contentType: 'application/json' });
    } else await route.fulfill({ status: 200, body: provider, contentType: 'text/html' });
  });
  return { uploads, sends };
}
const box = (p: Page) => p.getByRole('textbox', { name: 'Enter a prompt for Gemini' });
const seen = (p: Page) => p.evaluate(() => (window as unknown as { seen: string[] }).seen);
const chips = (p: Page) => p.locator('uploader-file-preview');
const txt = (name: string, text: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(text),
});
const attachClean = async (p: Page, name = 'notes.txt') => {
  await p.locator('#file').setInputFiles(txt(name, 'Agenda: kickoff, demo'));
  await expect(chips(p).filter({ hasText: name })).toHaveCount(1);
};
// The approval follows the indicator count until it has been stable; let that window close.
const settle = (p: Page) => p.waitForTimeout(2200);
const sendText = async (p: Page, text: string) => {
  await box(p).fill(text);
  await box(p).press('Enter');
};
const UNCHECKED = 'was not checked by Boundry';

test.describe('attachment approval is bound to the inspected set', () => {
  test('an approved file does not authorize a later unknown attachment', async ({
    context,
    page,
  }) => {
    const { uploads, sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await attachClean(page);
    await settle(page);
    await page.locator('#cloud').click();
    await expect(chips(page)).toHaveCount(2);
    await sendText(page, 'Summarize these');
    await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
    expect(sends).toEqual([]);
    // Removing the unknown attachment restores the approved state.
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByTitle('remove drive-document.pdf').click();
    await box(page).press('Enter');
    await expect.poll(() => sends).toEqual([{ text: 'Summarize these', files: ['notes.txt'] }]);
    expect(uploads.map((u) => u.name)).toEqual(['notes.txt']);
    expect(await seen(page)).toEqual(['notes.txt']);
  });
  test('removing the approved file and adding an unknown one is not covered', async ({
    context,
    page,
  }) => {
    const { sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await attachClean(page);
    await settle(page);
    await page.getByTitle('remove notes.txt').click();
    await expect(chips(page)).toHaveCount(0);
    await page.locator('#cloud').click();
    await sendText(page, 'Summarize this');
    await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
    expect(sends).toEqual([]);
  });
  test('an unknown attachment present before a delivery stays unapproved', async ({
    context,
    page,
  }) => {
    const { sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await page.locator('#cloud').click();
    await attachClean(page);
    await settle(page);
    await sendText(page, 'Summarize these');
    await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
    expect(sends).toEqual([]);
  });
  test('an unknown attachment alone blocks; plain text without attachments sends', async ({
    context,
    page,
  }) => {
    const { sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await page.locator('#cloud').click();
    await sendText(page, 'Summarize this');
    await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByTitle('remove drive-document.pdf').click();
    await box(page).press('Enter');
    await expect.poll(() => sends).toEqual([{ text: 'Summarize this', files: [] }]);
  });
  test('several approved files, then a replacement delivery, all send', async ({
    context,
    page,
  }) => {
    const { uploads, sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await page.locator('#file').setInputFiles([txt('a.txt', 'Agenda A'), txt('b.txt', 'Agenda B')]);
    await expect(chips(page)).toHaveCount(2);
    await settle(page);
    await page.getByTitle('remove a.txt').click();
    await attachClean(page, 'c.txt');
    await sendText(page, 'Compare');
    await expect.poll(() => sends).toEqual([{ text: 'Compare', files: ['b.txt', 'c.txt'] }]);
    expect(uploads.map((u) => u.name)).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });
  test('a sanitized replacement is an approved attachment', async ({ context, page }) => {
    const { uploads, sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await page.locator('#file').setInputFiles(txt('people.csv', 'name,ssn\nAna,123-45-6789\n'));
    await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
    await expect(chips(page)).toHaveCount(1);
    await sendText(page, 'Summarize');
    await expect
      .poll(() => sends)
      .toEqual([{ text: 'Summarize', files: ['people.boundry-redacted.csv'] }]);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.body.toString('utf8')).toBe('name,ssn\nAna,[REDACTED_SSN]\n');
  });
  test('navigation invalidates the approval', async ({ context, page }) => {
    const { sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await attachClean(page);
    await settle(page);
    await page.evaluate(() => history.pushState({}, '', '/app/another-chat'));
    await sendText(page, 'Summarize');
    await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
    expect(sends).toEqual([]);
  });
  test('a settings change invalidates the approval; re-attaching restores it', async ({
    context,
    page,
    extensionId,
  }) => {
    const { sends } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await attachClean(page);
    await settle(page);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.locator('#terms').fill('Project Juniper');
    await options.locator('#save-terms').click();
    await expect(options.locator('#terms-status')).toHaveText('Settings saved on this device.');
    await page.bringToFront();
    await sendText(page, 'Summarize');
    await expect(page.getByRole('dialog')).toContainText(UNCHECKED);
    expect(sends).toEqual([]);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByTitle('remove notes.txt').click();
    await attachClean(page);
    await box(page).press('Enter');
    await expect.poll(() => sends).toEqual([{ text: 'Summarize', files: ['notes.txt'] }]);
  });
});

test.describe('file names and encodings at the upload boundary', () => {
  test('a sensitive file name never reaches the page; the renamed copy does, with the same bytes', async ({
    context,
    page,
  }) => {
    const { uploads } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await page.locator('#file').setInputFiles(txt('SSN 123-45-6789.txt', 'Public meeting notes'));
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('1 sensitive finding: Social Security number (1)');
    await expect(dialog).toContainText('the file name itself contains sensitive information');
    await expect(page.getByRole('button', { name: 'Attach anyway' })).toHaveCount(0);
    await page.waitForTimeout(1000);
    expect(uploads).toEqual([]);
    expect(await seen(page)).toEqual([]);
    await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
    await expect.poll(() => uploads.length).toBe(1);
    expect(uploads[0]!.name).toBe('SSN [REDACTED_SSN].txt');
    expect(uploads[0]!.body.toString('utf8')).toBe('Public meeting notes');
    expect(await seen(page)).toEqual(['SSN [REDACTED_SSN].txt']);
  });
  test('a review-level file name can be attached anyway or renamed', async ({ context, page }) => {
    const { uploads } = await site(context);
    await page.goto('https://gemini.google.com/app');
    await page.locator('#file').setInputFiles(txt('ana@example.com notes.txt', 'Agenda'));
    await expect(page.getByRole('dialog')).toContainText('Email addresses (1)');
    await page.getByRole('button', { name: 'Attach anyway' }).click();
    await expect.poll(() => uploads.map((u) => u.name)).toEqual(['ana@example.com notes.txt']);
  });
  test('a UTF-16 Word document with an SSN is blocked before the page or the network', async ({
    context,
    page,
  }) => {
    const { uploads } = await site(context);
    await page.goto('https://gemini.google.com/app');
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const xml = `<?xml version="1.0" encoding="UTF-16"?><w:document ${W}><w:body>${para('SSN: 123-45-6789')}</w:body></w:document>`;
    const part = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
    const docx = Buffer.from(
      makeDocx({ body: '', extra: { 'word/document.xml': new Uint8Array(part) } }),
    );
    await page.locator('#file').setInputFiles({ name: 'utf16.docx', mimeType: '', buffer: docx });
    await expect(page.getByRole('dialog')).toContainText('utf16.docx: 1 sensitive finding');
    await page.waitForTimeout(1000);
    expect(uploads).toEqual([]);
    expect(await seen(page)).toEqual([]);
    await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
    await expect.poll(() => uploads.length).toBe(1);
    // A Word copy: the rewritten part is UTF-8 and its declaration says so.
    expect(uploads[0]!.name).toBe('utf16.boundry-redacted.docx');
    const document = strFromU8(unzipSync(uploads[0]!.body)['word/document.xml']!);
    expect(document).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect(document).not.toContain('123-45-6789');
    expect(document).toContain('SSN: [REDACTED_SSN]');
  });
  test('a Word part in an unsupported encoding is not delivered as the original', async ({
    context,
    page,
  }) => {
    const { uploads } = await site(context);
    await page.goto('https://gemini.google.com/app');
    const xml = `<?xml version="1.0" encoding="windows-1252"?><w:document><w:body>${para('Notes')}</w:body></w:document>`;
    const docx = Buffer.from(makeDocx({ body: '', extra: { 'word/document.xml': strToU8(xml) } }));
    await page
      .locator('#file')
      .setInputFiles({ name: 'legacy-encoding.docx', mimeType: '', buffer: docx });
    await expect(page.getByRole('dialog')).toContainText('could not be decoded');
    await expect(page.getByRole('button', { name: 'Attach anyway' })).toHaveCount(0);
    await page.waitForTimeout(1000);
    expect(uploads).toEqual([]);
    expect(await seen(page)).toEqual([]);
  });
});

test('file review shows "review" on the badge and counts a withheld clean-but-partial file', async ({
  context,
  page,
  extensionId,
}) => {
  await site(context);
  await page.goto('https://gemini.google.com/app');
  // Clean text, but an embedded image part: the original is withheld, with no findings.
  const docx = Buffer.from(makeDocx({ body: para('Team lunch moved to Friday.'), media: true }));
  await page.locator('#file').setInputFiles({ name: 'lunch.docx', mimeType: '', buffer: docx });
  await expect(page.getByRole('dialog')).toContainText('File could not be fully inspected');
  await expect(page.locator('boundry-status')).toHaveText('Boundry review');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('boundry-status')).toHaveText('Boundry active');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.locator('#stat-fileBlocked')).toHaveText('1');
  await expect(popup.locator('#stat-blocked')).toHaveText('0');
  await expect(popup.locator('#stat-warned')).toHaveText('0');
});

test('an unrecognized Send control makes the badge say unavailable; Enter is still checked', async ({
  context,
  page,
}) => {
  const { sends } = await site(context);
  await page.goto('https://gemini.google.com/app');
  await expect(page.locator('boundry-status')).toHaveText('Boundry active');
  // An unrecognized label Boundry does not know.
  await page
    .getByRole('button', { name: 'Send message' })
    .evaluate((b) => b.setAttribute('aria-label', 'Submit prompt now'));
  await box(page).fill('Explain hashing');
  await expect(page.locator('boundry-status')).toHaveText('Boundry unavailable');
  await box(page).fill('mi SSN es 123456789');
  await box(page).press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  expect(sends).toEqual([]);
});
