// Same-format copies at the browser boundary, with the real built extension (copies are built in
// its offscreen worker). Each test checks what the modeled page's handlers received (name and
// MIME type), what reached the upload endpoint (headers and bytes), that the bytes are a valid
// file of that format without the original values, and that the original never arrived.
import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';
import { decodedPackage, decodedPdf } from './decode';
import { makeDeck, makeWorkbook } from '../fixtures/office';

const MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
};
const page = `<!doctype html><html><body>
<div class="input-area"><fieldset class="input-area-fieldset"><div class="text-input-field">
<div id="previews"></div>
<rich-textarea><div class="ql-editor textarea" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"><p><br></p></div></rich-textarea>
<div class="trailing"><input type="file" id="file" multiple><button aria-label="Send message">Send</button></div>
</div></fieldset></div>
<div id="drop" style="height:120px;border:1px dashed #999">Drop files here</div>
<script>
window.seen = [];
const upload = (files) => {
  for (const f of files) {
    window.seen.push(f.name + '|' + f.type);
    fetch('/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
  }
};
const input = document.querySelector('#file');
input.addEventListener('change', () => upload(input.files));
const drop = document.querySelector('#drop');
drop.addEventListener('dragover', (e) => e.preventDefault());
drop.addEventListener('drop', (e) => { e.preventDefault(); upload(e.dataTransfer.files); });
</script></body></html>`;
type Upload = { name: string; type: string; body: Buffer };
async function site(context: BrowserContext) {
  const uploads: Upload[] = [];
  await context.route('https://gemini.google.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/upload') {
      uploads.push({
        name: url.searchParams.get('name')!,
        type: (await route.request().allHeaders())['content-type'] ?? '',
        body: route.request().postDataBuffer()!,
      });
      await route.fulfill({ status: 200, body: '{}' });
    } else await route.fulfill({ status: 200, body: page, contentType: 'text/html' });
  });
  return uploads;
}
const seen = (p: Page) => p.evaluate(() => (window as unknown as { seen: string[] }).seen);
const settled = (p: Page) => p.waitForTimeout(1200);
const fixture = (name: string) => readFileSync(`tests/fixtures/office/${name}`);
const absent = (text: string, values: string[]) =>
  values.forEach((v) => expect(text).not.toContain(v));

test('Excel workbook (authored by Excel): only the verified .xlsx copy is uploaded', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await p.locator('#file').setInputFiles({
    name: 'excel-authored.xlsx',
    mimeType: MIME.xlsx,
    buffer: fixture('excel-authored.xlsx'),
  });
  const dialog = p.getByRole('dialog');
  await expect(dialog).toContainText(
    'attaches excel-authored.boundry-redacted.xlsx (Excel workbook, structure kept)',
  );
  await expect(dialog).toContainText('formula results are recalculated when opened');
  await expect(dialog).toContainText('printer settings removed');
  await settled(p);
  expect(uploads).toEqual([]);
  expect(await seen(p)).toEqual([]);
  await p.waitForTimeout(400); // dialog fade-in
  await p.screenshot({ path: 'docs/results/files-xlsx-copy.png' });
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => [u.name, u.type]))
    .toEqual([['excel-authored.boundry-redacted.xlsx', MIME.xlsx]]);
  const parts = decodedPackage(uploads[0]!.body);
  expect(parts['xl/workbook.xml']).toContain('<sheet name="Customers"');
  absent(Object.values(parts).join('\n'), [
    'ana.lopez@example.com',
    '123-45-6789',
    'BOUNDRY_TEST_TOKEN',
    '5555 5555 5555 4444',
    'jane.smith@example.com',
  ]);
  expect(parts['xl/sharedStrings.xml']).toContain('[REDACTED_EMAIL]');
  expect(await seen(p)).toEqual([`excel-authored.boundry-redacted.xlsx|${MIME.xlsx}`]);
});

test('PowerPoint deck (authored by PowerPoint): only the verified .pptx copy is uploaded', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await p.locator('#file').setInputFiles({
    name: 'powerpoint-authored.pptx',
    mimeType: MIME.pptx,
    buffer: fixture('powerpoint-authored.pptx'),
  });
  const dialog = p.getByRole('dialog');
  await expect(dialog).toContainText(
    'attaches powerpoint-authored.boundry-redacted.pptx (PowerPoint presentation, layout kept)',
  );
  await expect(dialog).toContainText('pictures removed (they could not be inspected)');
  await expect(dialog).toContainText('placeholders are longer than the values');
  await settled(p);
  expect(uploads).toEqual([]);
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => [u.name, u.type]))
    .toEqual([['powerpoint-authored.boundry-redacted.pptx', MIME.pptx]]);
  const parts = decodedPackage(uploads[0]!.body);
  expect(parts['ppt/presentation.xml']).toContain('<p:sldIdLst>');
  absent(Object.values(parts).join('\n'), [
    '123-45-6789',
    '4111 1111 1111 1111',
    'BOUNDRY_TEST_TOKEN',
    'jane.smith@example.com',
    'help@example.com',
  ]);
  expect(await seen(p)).toEqual([`powerpoint-authored.boundry-redacted.pptx|${MIME.pptx}`]);
});

test('PDF (exported by Word): the layout-preserving .pdf copy is uploaded, values removed underneath', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await p.locator('#file').setInputFiles({
    name: 'word-exported.pdf',
    mimeType: MIME.pdf,
    buffer: fixture('word-exported.pdf'),
  });
  const dialog = p.getByRole('dialog');
  await expect(dialog).toContainText(
    'attaches word-exported.boundry-redacted.pdf (PDF, layout kept)',
  );
  await expect(dialog).toContainText('values removed from the page and covered with black boxes');
  await settled(p);
  expect(uploads).toEqual([]);
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => [u.name, u.type]))
    .toEqual([['word-exported.boundry-redacted.pdf', MIME.pdf]]);
  const decoded = await decodedPdf(uploads[0]!.body);
  absent(decoded, [
    'ana.lopez@example.com',
    'BOUNDRY_TEST_TOKEN',
    '555-0100',
    'jane.smith@example.com',
  ]);
  expect(await seen(p)).toEqual([`word-exported.boundry-redacted.pdf|${MIME.pdf}`]);
});

test('CSV and JSON by drag and drop: same formats, parseable, values replaced', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await p.locator('#drop').evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(
      new File(['name,email\r\n"Lopez, Ana",ana@example.com\r\n'], 'people.csv', {
        type: 'text/csv',
      }),
    );
    dt.items.add(
      new File(['{"user":{"ssn":"123-45-6789","card":4111111111111111}}'], 'export.json', {
        type: 'application/json',
      }),
    );
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(p.getByRole('dialog')).toContainText(
    'attaches export.boundry-redacted.json (JSON, structure kept)',
  );
  await expect(p.getByRole('dialog')).toContainText('sensitive numbers became text placeholders');
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => u.name).sort())
    .toEqual(['export.boundry-redacted.json', 'people.boundry-redacted.csv']);
  const csv = uploads.find((u) => u.name.endsWith('.csv'))!;
  const json = uploads.find((u) => u.name.endsWith('.json'))!;
  expect(csv.type).toBe('text/csv');
  expect(csv.body.toString('utf8')).toBe('name,email\r\n"Lopez, Ana",[REDACTED_EMAIL]\r\n');
  expect(json.type).toBe('application/json');
  expect(JSON.parse(json.body.toString('utf8'))).toEqual({
    user: { ssn: '[REDACTED_SSN]', card: '[REDACTED_PAYMENT_CARD]' },
  });
});

test('a mixed batch: each action delivers exactly what the review lists for it', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  const files = [
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Agenda: kickoff') },
    {
      name: 'book.xlsx',
      mimeType: MIME.xlsx,
      buffer: Buffer.from(makeWorkbook({ sheets: [{ name: 'S', rows: [['ana@example.com']] }] })),
    },
    {
      name: 'clip.pptx',
      mimeType: MIME.pptx,
      buffer: Buffer.from(makeDeck({ slides: [{ shapes: [['SSN 123-45-6789']] }], video: true })),
    },
    {
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]),
    },
  ];
  await p.locator('#file').setInputFiles(files);
  const dialog = p.getByRole('dialog');
  await expect(dialog).toContainText('notes.txt: no sensitive information found');
  await expect(dialog).toContainText(
    'attaches book.boundry-redacted.xlsx (Excel workbook, structure kept)',
  );
  await expect(dialog).toContainText(
    'no PowerPoint presentation copy: it contains embedded files or objects',
  );
  await expect(dialog).toContainText(
    'a text-only copy (clip.boundry-redacted.md) can be attached instead',
  );
  await expect(dialog).toContainText('photo.png: could not be inspected');
  await p.waitForTimeout(400); // dialog fade-in
  await p.screenshot({ path: 'docs/results/files-mixed-review.png' });
  // The primary action leaves out the deck (no same-format copy) and the picture.
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => u.name).sort())
    .toEqual(['book.boundry-redacted.xlsx', 'notes.txt']);
  // Again, explicitly choosing text-only copies: the deck's text-only copy is added, nothing else.
  await p.locator('#file').setInputFiles(files);
  await p.getByRole('button', { name: 'Attach, using text-only copies where needed' }).click();
  await expect.poll(() => uploads.length).toBe(5);
  expect(
    uploads
      .slice(2)
      .map((u) => u.name)
      .sort(),
  ).toEqual(['book.boundry-redacted.xlsx', 'clip.boundry-redacted.md', 'notes.txt']);
  absent(uploads.map((u) => u.body.toString('latin1')).join('\n'), ['123-45-6789']);
  expect((await seen(p)).some((s) => /clip\.pptx|photo\.png/.test(s))).toBe(false);
});

test('the isolated sanitizer is terminated on timeout and on cancellation', async ({
  context,
  extensionId,
}) => {
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extensionId}/options.html`);
  const big = Buffer.from(
    makeWorkbook({
      sheets: [
        { name: 'S', rows: Array.from({ length: 3000 }, (_, i) => [`ana${i}@example.com`, i]) },
      ],
    }),
  ).toString('base64');
  const results = await ext.evaluate(async (data) => {
    const runtime = (
      globalThis as unknown as {
        chrome: { runtime: { sendMessage(m: unknown): Promise<unknown> } };
      }
    ).chrome.runtime;
    const send = (m: unknown) => runtime.sendMessage(m);
    await send({ type: 'boundry-copy-ready' });
    const job = (id: string, timeoutMs?: number) =>
      send({ type: 'boundry-copy', id, name: 'big.xlsx', mime: '', data, terms: [], timeoutMs });
    const timedOut = await job('t1', 5);
    const pending = job('t2');
    await new Promise((r) => setTimeout(r, 50));
    await send({ type: 'boundry-copy-cancel', id: 't2' });
    const cancelled = await pending;
    const completed = await job('t3');
    return { timedOut, cancelled, completed: (completed as { ok: boolean; name?: string }).name };
  }, big);
  expect(results.timedOut).toEqual({ ok: false, limit: 'timeout' });
  expect(results.cancelled).toEqual({ ok: false, limit: 'cancelled' });
  expect(results.completed).toBe('big.boundry-redacted.xlsx');
});
