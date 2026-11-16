import { test, expect } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { decodedPdf } from './decode';
import { DEMO_LINES, DEMO_SECRETS, makeDocx, makePdf, para } from '../fixtures/files';

// An AI-site model that uploads IMMEDIATELY on selection, drop or paste (as ChatGPT does), before
// any Send. `window.seen` records every file its own handlers receive (DOM boundary); the route
// records every upload request body (network boundary). The security invariant is checked at both.
const uploader = `<!doctype html><html><body>
<div class="input-area"><fieldset class="input-area-fieldset"><div class="text-input-field">
<div id="previews"></div>
<rich-textarea><div class="ql-editor textarea" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"><p><br></p></div></rich-textarea>
<div class="trailing"><input type="file" id="file" multiple><button aria-label="Send message">Send</button></div>
</div></fieldset></div>
<div id="drop" style="height:120px;border:1px dashed #999">Drop files here</div>
<script>
window.seen = [];
const previews = document.querySelector('#previews');
const upload = (files) => {
  for (const f of files) {
    window.seen.push(f.name);
    const chip = document.createElement('uploader-file-preview');
    chip.textContent = f.name;
    previews.append(chip);
    fetch('/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
  }
};
const input = document.querySelector('#file');
input.addEventListener('input', () => { for (const f of input.files) window.seen.push('input:' + f.name); });
input.addEventListener('change', () => upload(input.files));
const drop = document.querySelector('#drop');
drop.addEventListener('dragover', (e) => e.preventDefault());
drop.addEventListener('drop', (e) => { e.preventDefault(); upload(e.dataTransfer.files); });
document.addEventListener('paste', (e) => { if (e.clipboardData.files.length) { e.preventDefault(); upload(e.clipboardData.files); } });
</script></body></html>`;

type Upload = { name: string; body: Buffer };
async function site(context: BrowserContext) {
  const uploads: Upload[] = [];
  await context.route('https://gemini.google.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/upload') {
      uploads.push({
        name: url.searchParams.get('name')!,
        body: route.request().postDataBuffer()!,
      });
      await route.fulfill({ status: 200, body: '{}' });
    } else await route.fulfill({ status: 200, body: uploader, contentType: 'text/html' });
  });
  return uploads;
}
const pdfDemo = () => Buffer.from(makePdf({ pages: [DEMO_LINES] }));
const docxDemo = () =>
  Buffer.from(
    makeDocx({
      body:
        para('Internal report (synthetic)') +
        para('Deploy token: ', 'BOUNDRY_TEST_TOKEN_', 'DEMO123456') +
        para('Employee SSN: 123-45', '-6789'),
      header: para('Owner: jane.smith@example.com'),
    }),
  );
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
const settled = (page: Page) => page.waitForTimeout(1200); // give any (forbidden) upload time to fire
const dropFiles = (page: Page, files: { name: string; type: string; data: Buffer }[]) =>
  page.locator('#drop').evaluate(
    (el, list) => {
      const dt = new DataTransfer();
      for (const f of list)
        dt.items.add(
          new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, {
            type: f.type,
          }),
        );
      el.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
    },
    files.map((f) => ({ ...f, data: f.data.toString('base64') })),
  );
const noSecrets = (text: string) => DEMO_SECRETS.forEach((s) => expect(text).not.toContain(s));

test.beforeEach(async ({ page, context }) => {
  void context;
  void page;
});

test('sensitive PDF: original never reaches the page or the network; only the verified sanitized copy is uploaded', async ({
  context,
  page,
}) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  await page
    .locator('#file')
    .setInputFiles({ name: 'customer-report.pdf', mimeType: 'application/pdf', buffer: pdfDemo() });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('customer-report.pdf: 3 sensitive findings');
  await expect(dialog).toContainText('Social Security number (1)');
  await expect(dialog).toContainText('Tokens & API keys (1)');
  await expect(dialog).toContainText('The original file was not attached.');
  await expect(page.getByRole('button', { name: 'Attach anyway' })).toHaveCount(0);
  await settled(page);
  expect(uploads).toEqual([]);
  expect(await seen(page)).toEqual([]);
  expect(await page.locator('#file').evaluate((i: HTMLInputElement) => i.files?.length)).toBe(0);
  await page.screenshot({ path: 'docs/results/files-pdf-blocked.png' });
  await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect.poll(() => uploads.length).toBe(1);
  const [copy] = uploads;
  // A new PDF with the page layout kept: values removed from the page content and covered.
  expect(copy!.name).toBe('customer-report.boundry-redacted.pdf');
  expect(copy!.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const decoded = await decodedPdf(copy!.body);
  noSecrets(decoded);
  expect(decoded).toContain('(Customer: Jane Smith) Tj');
  expect(decoded).toMatch(/ l h f/); // black boxes
  expect(await seen(page)).toEqual([
    'input:customer-report.boundry-redacted.pdf',
    'customer-report.boundry-redacted.pdf',
  ]);
});

test('sensitive DOCX by drag and drop: split runs detected, only the sanitized copy is uploaded', async ({
  context,
  page,
}) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  await dropFiles(page, [
    {
      name: 'internal-report.docx',
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      data: docxDemo(),
    },
  ]);
  await expect(page.getByRole('dialog')).toContainText(
    'internal-report.docx: 3 sensitive findings',
  );
  await settled(page);
  expect(uploads).toEqual([]);
  expect(await seen(page)).toEqual([]);
  await page.screenshot({ path: 'docs/results/files-docx-blocked.png' });
  await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => u.name))
    .toEqual(['internal-report.boundry-redacted.docx']);
  const parts = Object.values(unzipSync(uploads[0]!.body)).map((p) => strFromU8(p));
  noSecrets(parts.join('\n'));
  // Visible text of the body (runs joined): the value spanned three runs.
  const body = strFromU8(unzipSync(uploads[0]!.body)['word/document.xml']!);
  expect(body.replace(/<[^>]+>/g, '')).toContain('Deploy token: [REDACTED_TOKEN]');
});

test('unscannable image (picker and clipboard paste): rejected, no bytes leave', async ({
  context,
  page,
}) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  await page
    .locator('#file')
    .setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer: png });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('File could not be safely inspected');
  await expect(dialog).toContainText(
    'screenshot.png: could not be inspected · images cannot be inspected',
  );
  await expect(page.getByRole('button', { name: /Attach/ })).toHaveCount(0);
  await page.screenshot({ path: 'docs/results/files-unscannable.png' });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('textbox', { name: 'Enter a prompt for Gemini' }).evaluate((el, data) => {
    const dt = new DataTransfer();
    dt.items.add(
      new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'pasted.png', {
        type: 'image/png',
      }),
    );
    el.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }),
    );
  }, png.toString('base64'));
  await expect(page.getByRole('dialog')).toContainText('pasted.png: could not be inspected');
  await settled(page);
  expect(uploads).toEqual([]);
  expect(await seen(page)).toEqual([]);
});

test('clean PDF: exactly the original bytes are uploaded, with a confirmation', async ({
  context,
  page,
}) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  const clean = Buffer.from(makePdf({ pages: [['Team lunch moved to Friday.']] }));
  await page
    .locator('#file')
    .setInputFiles({ name: 'memo.pdf', mimeType: 'application/pdf', buffer: clean });
  await expect(page.locator('[data-boundry-notice]')).toHaveText(
    'File scanned. No sensitive information detected.',
  );
  await expect.poll(() => uploads.length).toBe(1);
  expect(uploads[0]!.name).toBe('memo.pdf');
  expect(uploads[0]!.body.equals(clean)).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('review-only file: "Attach anyway" uploads the original once', async ({ context, page }) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  const doc = Buffer.from(makeDocx({ body: para('Send the agenda to ana@example.com') }));
  await page.locator('#file').setInputFiles({ name: 'agenda.docx', mimeType: '', buffer: doc });
  await expect(page.getByRole('dialog')).toContainText(
    'agenda.docx: 1 sensitive finding: Email addresses (1)',
  );
  await settled(page);
  expect(uploads).toEqual([]);
  await page.getByRole('button', { name: 'Attach anyway' }).click();
  await expect.poll(() => uploads.length).toBe(1);
  expect(uploads[0]!.body.equals(doc)).toBe(true);
});

test('multiple files: clean ones and sanitized copies are delivered; the unscannable one never', async ({
  context,
  page,
}) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  await page.locator('#file').setInputFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Agenda: kickoff, demo') },
    { name: 'customer-report.pdf', mimeType: 'application/pdf', buffer: pdfDemo() },
    { name: 'photo.png', mimeType: 'image/png', buffer: png },
  ]);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('notes.txt: no sensitive information found');
  await expect(dialog).toContainText('customer-report.pdf: 3 sensitive findings');
  await expect(dialog).toContainText('photo.png: could not be inspected');
  await settled(page);
  expect(uploads).toEqual([]);
  await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => u.name).sort())
    .toEqual(['customer-report.boundry-redacted.pdf', 'notes.txt']);
  noSecrets(await decodedPdf(uploads.find((u) => u.name.endsWith('.pdf'))!.body));
  expect((await seen(page)).filter((n) => /photo|customer-report.pdf/.test(n))).toEqual([]);
});

test('cancel delivers nothing; a second attempt during review is refused', async ({
  context,
  page,
}) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  await page
    .locator('#file')
    .setInputFiles({ name: 'customer-report.pdf', mimeType: 'application/pdf', buffer: pdfDemo() });
  await expect(page.getByRole('dialog')).toBeVisible();
  await dropFiles(page, [{ name: 'other.txt', type: 'text/plain', data: Buffer.from('hello') }]);
  await expect(page.locator('[data-boundry-notice]')).toHaveText(
    'Finish the current file review first.',
  );
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await settled(page);
  expect(uploads).toEqual([]);
  expect(await seen(page)).toEqual([]);
});

test('navigating away during inspection delivers nothing', async ({ context, page }) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  const big = Buffer.from(
    makePdf({ pages: Array.from({ length: 150 }, (_, i) => [`Page ${i} public text`]) }),
  );
  await page
    .locator('#file')
    .setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: big });
  await page.evaluate(() => history.pushState({}, '', '/app/another-chat'));
  await page.waitForTimeout(4000);
  expect(uploads).toEqual([]);
  expect(await seen(page)).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a PDF disguised as .txt is inspected as a PDF', async ({ context, page }) => {
  const uploads = await site(context);
  await page.goto('https://gemini.google.com/app');
  await page
    .locator('#file')
    .setInputFiles({ name: 'readme.txt', mimeType: 'text/plain', buffer: pdfDemo() });
  await expect(page.getByRole('dialog')).toContainText('readme.txt: 3 sensitive findings');
  await settled(page);
  expect(uploads).toEqual([]);
});

// The three Google-demo scenarios on the controlled demo page, with the real upload receiver.
test.describe('demo page: attachment scenarios', () => {
  type Row = { name: string; bytes: number; secrets: string[] };
  const received = async (page: Page): Promise<Row[]> =>
    (await page.request.get('/api/uploads')).json();
  const demoFile = (name: string) => `docs/test-files/${name}`;
  test.beforeEach(async ({ page }) => {
    await page.request.delete('/api/uploads');
    await page.goto('/');
  });
  test('Demo 1: sensitive PDF → only the sanitized copy reaches the receiver', async ({ page }) => {
    await page.locator('#attachments').setInputFiles(demoFile('customer-report.pdf'));
    await expect(page.getByRole('dialog')).toContainText(
      'customer-report.pdf: 3 sensitive findings',
    );
    await settled(page);
    expect(await received(page)).toEqual([]);
    await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
    await expect(page.locator('#uploads li')).toHaveCount(1);
    expect(await received(page)).toMatchObject([
      { name: 'customer-report.boundry-redacted.pdf', secrets: [] },
    ]);
    await page
      .locator('.receiver')
      .last()
      .screenshot({ path: 'docs/results/demo-pdf-receiver.png' });
  });
  test('Demo 2: Word document → original blocked, sanitized Word copy delivered', async ({
    page,
  }) => {
    await page.locator('#attachments').setInputFiles(demoFile('internal-report.docx'));
    await expect(page.getByRole('dialog')).toContainText(
      'internal-report.docx: 3 sensitive findings',
    );
    await settled(page);
    expect(await received(page)).toEqual([]);
    await page.getByRole('button', { name: 'Attach sanitized copy' }).click();
    await expect(page.locator('#uploads li')).toHaveCount(1);
    expect(await received(page)).toMatchObject([
      { name: 'internal-report.boundry-redacted.docx', secrets: [] },
    ]);
  });
  test('Demo 3: unreadable files → rejected, the receiver gets nothing', async ({ page }) => {
    await page
      .locator('#attachments')
      .setInputFiles([demoFile('scanned-contract.pdf'), demoFile('screenshot.png')]);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('File could not be safely inspected');
    await expect(dialog).toContainText(
      'scanned-contract.pdf: could not be inspected · no readable text',
    );
    await expect(dialog).toContainText(
      'screenshot.png: could not be inspected · images cannot be inspected',
    );
    await page.screenshot({ path: 'docs/results/demo-unscannable.png' });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settled(page);
    expect(await received(page)).toEqual([]);
  });
  test('Control: clean PDF and DOCX attach unchanged', async ({ page }) => {
    await page
      .locator('#attachments')
      .setInputFiles([demoFile('meeting-notes.pdf'), demoFile('project-plan.docx')]);
    await expect(page.locator('#uploads li')).toHaveCount(2);
    expect((await received(page)).map((r) => [r.name, r.secrets])).toEqual([
      ['meeting-notes.pdf', []],
      ['project-plan.docx', []],
    ]);
  });
});
