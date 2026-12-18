// Word copies at the browser boundary, with the real built extension on a modeled provider page
// that uploads on selection and drop. Every test checks what the page's own handlers received
// (name and MIME type), what reached the upload endpoint (headers and bytes), and that the original
// never arrived. Synthetic data only.
import { test, expect } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { makeDocx, para } from '../fixtures/files';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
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
const settled = (p: Page) => p.waitForTimeout(1200); // time for any (forbidden) upload to fire
const parts = (body: Buffer) =>
  Object.fromEntries(Object.entries(unzipSync(body)).map(([n, v]) => [n, strFromU8(v)]));
const visible = (xml: string) =>
  [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<\/w:p>/g)]
    .map((m) => (m[1] === undefined ? '\n' : m[1]))
    .join('');
const core = strToU8(
  '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Alex Doe</dc:creator><cp:lastModifiedBy>Alex Doe</cp:lastModifiedBy></cp:coreProperties>',
);
const twoLine = () =>
  Buffer.from(
    makeDocx({
      body: para('Employee SSN: 123-45-6789') + para('Employee email: alex@example.com'),
      extra: { 'docProps/core.xml': core },
    }),
  );
const SECRETS = ['123-45-6789', 'alex@example.com', 'Alex Doe'];
/** The upload is a valid package and no original value appears in any part. */
const sanitizedPackage = (u: Upload) => {
  const p = parts(u.body);
  expect(Object.keys(p)).toEqual(
    expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']),
  );
  const all = Object.values(p).join('\n');
  for (const s of SECRETS) expect(all).not.toContain(s);
  return p;
};
const dropFiles = (p: Page, files: { name: string; type: string; data: Buffer }[]) =>
  p.locator('#drop').evaluate(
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

test('the two-line Word example: only a verified .docx copy reaches the page and the network', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await expect(p.locator('boundry-status')).toContainText('Boundry active');
  await p.locator('#file').setInputFiles({ name: 'file.docx', mimeType: DOCX, buffer: twoLine() });
  const dialog = p.getByRole('dialog');
  await expect(dialog).toContainText('file.docx: 2 sensitive findings');
  await expect(dialog).toContainText(
    'attaches file.boundry-redacted.docx (Word document, layout kept)',
  );
  await expect(dialog).toContainText('Copies are new files of the same type');
  await expect(dialog).not.toContainText('layout, images and embedded objects are removed');
  await settled(p);
  expect(uploads).toEqual([]);
  expect(await seen(p)).toEqual([]);
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect.poll(() => uploads.length).toBe(1);
  const [copy] = uploads;
  expect(copy!.name).toBe('file.boundry-redacted.docx');
  expect(copy!.type).toBe(DOCX);
  expect(await seen(p)).toEqual([`file.boundry-redacted.docx|${DOCX}`]);
  const parts = sanitizedPackage(copy!);
  expect(visible(parts['word/document.xml']!)).toBe(
    'Employee SSN: [REDACTED_SSN]\nEmployee email: [REDACTED_EMAIL]\n',
  );
  await settled(p);
  expect(uploads).toHaveLength(1);
});

test('drag and drop: tables, header, comments, tracked changes and links are rewritten in the .docx', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await expect(p.locator('boundry-status')).toContainText('Boundry active');
  const body =
    para('Report for ', 'the review board') +
    '<w:p><w:r><w:t xml:space="preserve">SSN 123-</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>45-6789</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc>' +
    para('Email') +
    '</w:tc><w:tc>' +
    para('alex@example.com') +
    '</w:tc></w:tr></w:tbl>' +
    '<w:p><w:del w:id="1" w:author="Alex Doe"><w:r><w:delText>old 123-45-6789</w:delText></w:r></w:del></w:p>' +
    '<w:p><w:hyperlink r:id="rId9" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:r><w:t>mail us</w:t></w:r></w:hyperlink></w:p>';
  const data = Buffer.from(
    makeDocx({
      body,
      header: para('Owner: alex@example.com'),
      comments: para('Checked 123-45-6789'),
      link: 'mailto:alex@example.com',
      extra: { 'docProps/core.xml': core },
    }),
  );
  await dropFiles(p, [{ name: 'hr record.docx', type: DOCX, data }]);
  await expect(p.getByRole('dialog')).toContainText('hr record.docx:');
  await settled(p);
  expect(uploads).toEqual([]);
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect
    .poll(() => uploads.map((u) => [u.name, u.type]))
    .toEqual([['hr record.boundry-redacted.docx', DOCX]]);
  const parts = sanitizedPackage(uploads[0]!);
  expect(parts['word/document.xml']).toContain('<w:tbl><w:tr><w:tc>');
  expect(parts['word/document.xml']).toContain('<w:rPr><w:b/></w:rPr>');
  expect(visible(parts['word/document.xml']!)).toContain('SSN [REDACTED_SSN]\n');
  expect(visible(parts['word/header1.xml']!)).toBe('Owner: [REDACTED_EMAIL]\n');
  expect(visible(parts['word/comments.xml']!)).toBe('Checked [REDACTED_SSN]\n');
  expect(parts['word/_rels/document.xml.rels']).toContain('mailto:%5BREDACTED_EMAIL%5D');
  expect(await seen(p)).toEqual([`hr record.boundry-redacted.docx|${DOCX}`]);
});

test('a Word file with a picture gets a Word copy without the picture, and says so', async ({
  context,
  page: p,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await expect(p.locator('boundry-status')).toContainText('Boundry active');
  const data = Buffer.from(makeDocx({ body: para('Employee SSN: 123-45-6789'), media: true }));
  await p.locator('#file').setInputFiles({ name: 'photo-id.docx', mimeType: DOCX, buffer: data });
  const dialog = p.getByRole('dialog');
  await expect(dialog).toContainText('photo-id.boundry-redacted.docx');
  await expect(dialog).toContainText('pictures removed (they could not be inspected)');
  await settled(p);
  expect(uploads).toEqual([]);
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect.poll(() => uploads.map((u) => u.name)).toEqual(['photo-id.boundry-redacted.docx']);
  const parts = sanitizedPackage(uploads[0]!);
  expect(Object.keys(parts).filter((n) => /media\//.test(n))).toEqual([]);
  expect(parts['word/document.xml']).not.toContain('<w:drawing');
  expect(visible(parts['word/document.xml']!)).toContain('Employee SSN: [REDACTED_SSN]');
  expect(uploads[0]!.body.includes('123-45-6789')).toBe(false);
});

test('cancelling the review delivers nothing', async ({ context, page: p }) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await expect(p.locator('boundry-status')).toContainText('Boundry active');
  await p.locator('#file').setInputFiles({ name: 'file.docx', mimeType: DOCX, buffer: twoLine() });
  await expect(p.getByRole('button', { name: 'Attach sanitized copy' })).toBeVisible();
  await p.getByRole('button', { name: 'Cancel', exact: true }).click();
  await settled(p);
  expect(uploads).toEqual([]);
  expect(await seen(p)).toEqual([]);
});

test('a settings change during the review invalidates the attempt: nothing is delivered', async ({
  context,
  page: p,
  extensionId,
}) => {
  const uploads = await site(context);
  await p.goto('https://gemini.google.com/app');
  await expect(p.locator('boundry-status')).toContainText('Boundry active');
  await p.locator('#file').setInputFiles({ name: 'file.docx', mimeType: DOCX, buffer: twoLine() });
  await expect(p.getByRole('button', { name: 'Attach sanitized copy' })).toBeVisible();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.locator('#terms').fill('Project Juniper');
  await options.locator('#save-terms').click();
  await expect(options.locator('#terms-status')).toHaveText('Settings saved on this device.');
  await p.bringToFront();
  await expect(p.getByRole('dialog')).toHaveCount(0);
  await settled(p);
  expect(uploads).toEqual([]);
  expect(await seen(p)).toEqual([]);
});
