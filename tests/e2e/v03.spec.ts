import { test, expect } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Modeled after the live Gemini composer (Quill editor in rich-textarea, "Send message" button,
// file previews inside the input fieldset). A model, not Google's code.
const gemini = `<!doctype html><html><body>
<div class="input-area"><fieldset class="input-area-fieldset"><div class="text-input-field">
<div id="previews"></div>
<rich-textarea><div class="ql-editor textarea" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"><p><br></p></div></rich-textarea>
<div class="trailing"><input type="file" id="file" multiple hidden><button aria-label="Send message">Send</button></div>
</div></fieldset></div>
<div id="drop" style="height:80px;border:1px dashed #999">Drop files here</div>
<script>
const e=document.querySelector('[role=textbox]'),send=document.querySelector('[aria-label="Send message"]'),previews=document.querySelector('#previews');let files=[];
const add=(list)=>{for(const f of list){files.push(f);const chip=document.createElement('uploader-file-preview');chip.textContent=f.name;previews.append(chip);}};
document.querySelector('#file').addEventListener('change',(ev)=>add(ev.target.files));
const drop=document.querySelector('#drop');drop.addEventListener('dragover',(ev)=>ev.preventDefault());drop.addEventListener('drop',(ev)=>{ev.preventDefault();add(ev.dataTransfer.files);});
e.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();send.click();}});
send.addEventListener('click',async()=>{const text=e.innerText.trim();if(!text&&!files.length)return;const bodies=await Promise.all(files.map((f)=>f.text()));await fetch('/_/model',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,files:bodies})});e.innerHTML='<p><br></p>';previews.replaceChildren();files=[];});
</script></body></html>`;
const claude = `<!doctype html><html><body><fieldset><div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Write your prompt to Claude"><p><br></p></div><button aria-label="Send message">Send</button></fieldset>
<script>const e=document.querySelector('[role=textbox]'),b=document.querySelector('button');
e.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();b.click();}});
b.addEventListener('click',()=>{const text=e.innerText.trim();if(text)fetch('/api/append_message',{method:'POST',body:JSON.stringify({text})}).then(()=>{e.innerHTML='<p><br></p>';});});</script></body></html>`;
const copilot = `<!doctype html><html><body><form onsubmit="return false"><textarea id="userInput" data-testid="composer-input" aria-label="Message Copilot"></textarea><button type="button" data-testid="submit-button" aria-label="Submit message">Send</button></form>
<script>const e=document.querySelector('textarea'),b=document.querySelector('button');
e.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();b.click();}});
b.addEventListener('click',()=>{const text=e.value.trim();if(text)fetch('/c/api/chat',{method:'POST',body:JSON.stringify({text})}).then(()=>{e.value='';});});</script></body></html>`;
// Ids, classes and labels copied from a signed-in copilot.cloud.microsoft session. Like Lexical,
// the model owns its DOM: pasted text is applied asynchronously, at the selection it last saw on
// 'selectionchange' (pasting before that event appends instead of replacing, as seen live).
const m365 = `<!doctype html><html><body><div id="m365-chat-input-shared-container"><div><div class="fai-BebopLiteChatInput"><div class="fai-BebopLiteChatInput__inputWrapper"><span class="fai-EditorInput"><span id="m365-chat-editor-target-element" class="fai-EditorInput__input" role="textbox" aria-label="Message Copilot" contenteditable="true"><p><br></p></span></span></div>
<button data-testid="PlusMenuButton" aria-label="Add and manage sources" type="button">+</button><input type="file" id="upload-file-button" hidden><button aria-label="Start dictation" type="button">Mic</button><button class="fui-Button fai-SendButton" aria-label="Send" type="submit">Send</button></div></div></div>
<script>const e=document.querySelector('[role=textbox]'),b=document.querySelector('.fai-SendButton');
e.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();b.click();}});
let all=false;document.addEventListener('selectionchange',()=>{const s=getSelection();all=e.innerText.trim()!==''&&s.toString().trim()===e.innerText.trim();});
e.addEventListener('paste',(ev)=>{ev.preventDefault();const t=(all?'':e.innerText.trim())+ev.clipboardData.getData('text/plain');queueMicrotask(()=>e.replaceChildren(...t.split('\\n').map((line)=>{const p=document.createElement('p');p.textContent=line;return p;})));});
b.addEventListener('click',()=>{const text=e.innerText.trim();if(text)fetch('/m365Copilot/Chathub',{method:'POST',body:JSON.stringify({text})}).then(()=>{e.innerHTML='<p><br></p>';});});</script></body></html>`;

async function site(context: BrowserContext, origin: string, html: string, api: string) {
  const bodies: { text: string; files?: string[] }[] = [];
  await context.route(`${origin}/**`, async (route) => {
    if (new URL(route.request().url()).pathname === api) {
      bodies.push(JSON.parse(route.request().postData()!));
      await route.fulfill({ status: 200, body: '{}', contentType: 'application/json' });
    } else await route.fulfill({ status: 200, body: html, contentType: 'text/html' });
  });
  return bodies;
}
const file = (name: string, mimeType: string, text: string) => ({
  name,
  mimeType,
  buffer: Buffer.from(text),
});
const SSN_CSV = 'name,ssn\nAna Test,123-45-6789\n';
const CLEAN_CSV = 'city,visits\nLima,12\nQuito,7\n';
const geminiBox = (p: Page) => p.getByRole('textbox', { name: 'Enter a prompt for Gemini' });
const dropFile = (p: Page, name: string, text: string) =>
  p.locator('#drop').evaluate(
    (el, [n, t]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([t!], n!, { type: 'text/plain' }));
      el.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
    },
    [name, text],
  );

test.describe('Gemini (modeled)', () => {
  test('recognizes the composer, blocks SSN, sends safe text once', async ({ context, page }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await expect(page.locator('boundry-status')).toHaveText('Boundry active');
    await geminiBox(page).fill('My SSN is 123-45-6789');
    await geminiBox(page).press('Enter');
    await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(bodies).toEqual([]);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await geminiBox(page).fill('Explain hashing');
    await geminiBox(page).press('Enter');
    await expect.poll(() => bodies).toEqual([{ text: 'Explain hashing', files: [] }]);
  });
  test('a text file with an SSN is never handed to the page', async ({ context, page }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await page.locator('#file').setInputFiles(file('customers.csv', 'text/csv', SSN_CSV));
    await expect(page.getByRole('dialog')).toContainText('not attached');
    await expect(page.getByRole('dialog')).toContainText('Social Security number');
    await expect(page.getByRole('button', { name: 'Attach anyway' })).toHaveCount(0);
    await page.waitForTimeout(400); // let the dialog finish fading in
    await page.screenshot({ path: 'docs/results/v03-file-blocked.png' });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('uploader-file-preview')).toHaveCount(0);
    expect(await page.locator('#file').evaluate((i: HTMLInputElement) => i.files?.length)).toBe(0);
    expect(bodies).toEqual([]);
  });
  test('a clean text file attaches and sends with the message', async ({ context, page }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await page.locator('#file').setInputFiles(file('visits.csv', 'text/csv', CLEAN_CSV));
    await expect(page.locator('uploader-file-preview')).toHaveText('visits.csv');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await geminiBox(page).fill('Summarize this file');
    await geminiBox(page).press('Enter');
    await expect.poll(() => bodies).toEqual([{ text: 'Summarize this file', files: [CLEAN_CSV] }]);
  });
  test('a file with only emails asks before attaching', async ({ context, page }) => {
    await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await page
      .locator('#file')
      .setInputFiles(file('contacts.txt', 'text/plain', 'Ana <ana@example.com>'));
    await expect(page.getByRole('dialog')).toContainText('review before attaching');
    await page.getByRole('button', { name: 'Attach anyway' }).click();
    await expect(page.locator('uploader-file-preview')).toHaveText('contacts.txt');
  });
  test('uninspectable files never reach the page; text still sends', async ({ context, page }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    // Real PNG signature: the type comes from the bytes, not the name.
    const png = {
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]),
    };
    await page.locator('#file').setInputFiles(png);
    await expect(page.getByRole('dialog')).toContainText('File could not be safely inspected');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('uploader-file-preview')).toHaveCount(0);
    await geminiBox(page).fill('What is a good picture caption?');
    await geminiBox(page).press('Enter');
    await expect
      .poll(() => bodies)
      .toEqual([{ text: 'What is a good picture caption?', files: [] }]);
  });
  test('drag-and-drop is scanned too', async ({ context, page }) => {
    await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await dropFile(page, 'notes.txt', 'api_key = sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX');
    await expect(page.getByRole('dialog')).toContainText('Tokens & API keys');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('uploader-file-preview')).toHaveCount(0);
    await dropFile(page, 'plan.txt', 'Agenda: kickoff, demo, next steps');
    await expect(page.locator('uploader-file-preview')).toHaveText('plan.txt');
  });
  test('pasting sensitive text shows an early notice; send still blocks', async ({
    context,
    page,
  }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await geminiBox(page).click();
    await geminiBox(page).evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'Card 4111 1111 1111 1111, mail ana@example.com');
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }),
      );
      document.execCommand('insertText', false, 'Card 4111 1111 1111 1111, mail ana@example.com');
    });
    await expect(page.locator('[data-boundry-notice]')).toHaveText(
      'Pasted text contains: Payment cards, Email addresses. You will review it before sending.',
    );
    await page.screenshot({ path: 'docs/results/v03-paste-notice.png' });
    await geminiBox(page).press('Enter');
    await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
    expect(bodies).toEqual([]);
  });
});

for (const [name, origin, html, api, box] of [
  ['Claude', 'https://claude.ai', claude, '/api/append_message', 'Write your prompt to Claude'],
  ['Copilot', 'https://copilot.microsoft.com', copilot, '/c/api/chat', 'Message Copilot'],
  [
    'M365 Copilot',
    'https://copilot.cloud.microsoft',
    m365,
    '/m365Copilot/Chathub',
    'Message Copilot',
  ],
] as const)
  test(`${name} (modeled): SSN blocks on Enter and click; safe text sends`, async ({
    context,
    page,
  }) => {
    const bodies = await site(context, origin, html, api);
    await page.goto(`${origin}/new`);
    await expect(page.locator('boundry-status')).toHaveText('Boundry active');
    const editor = page.getByRole('textbox', { name: box });
    await editor.fill('mi SSN es 123456789');
    await editor.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('Social Security number');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: /^(Send message|Submit message|Send)$/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(bodies).toEqual([]);
    await page.getByRole('button', { name: 'Redact draft' }).click();
    await expect(page.locator('[data-boundry-notice]')).toBeVisible();
    expect(
      await editor.evaluate((e) =>
        e instanceof HTMLTextAreaElement ? e.value : (e as HTMLElement).innerText,
      ),
    ).toBe('mi SSN es [REDACTED_SSN]');
    await editor.press('Enter');
    await expect.poll(() => bodies).toEqual([{ text: 'mi SSN es [REDACTED_SSN]' }]);
  });

test('a slow editor storing invisible characters still confirms the redaction', async ({
  context,
  page,
}) => {
  const bodies = await site(
    context,
    'https://copilot.cloud.microsoft',
    m365,
    '/m365Copilot/Chathub',
  );
  await page.goto('https://copilot.cloud.microsoft/');
  // Seen live on M365 Copilot: the change lands later than 500 ms, with NBSPs and an empty line.
  await page.evaluate(() =>
    window.addEventListener(
      'paste',
      (ev) => {
        const editor = document.querySelector('[role=textbox]')!;
        const text = (ev as ClipboardEvent).clipboardData!.getData('text/plain');
        ev.preventDefault();
        ev.stopImmediatePropagation();
        setTimeout(() => {
          editor.innerHTML = `<p>${text.replaceAll(' ', '&nbsp;')}</p><p><br></p>`;
        }, 800);
      },
      true,
    ),
  );
  const editor = page.getByRole('textbox', { name: 'Message Copilot' });
  await editor.fill('Write to ana@example.com today');
  await editor.press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(page.locator('[data-boundry-notice]')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await editor.press('Enter');
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]!.text.replace(/\s+/g, ' ')).toBe('Write to [REDACTED_EMAIL] today');
});

test('an inline editor that ignores redaction keeps the draft and reports it', async ({
  context,
  page,
}) => {
  const ignoresPaste = m365.replace(/e\.addEventListener\('paste'.*\n/, '');
  const bodies = await site(context, 'https://copilot.cloud.microsoft', ignoresPaste, '/x');
  await page.goto('https://copilot.cloud.microsoft/');
  const editor = page.getByRole('textbox', { name: 'Message Copilot' });
  await editor.fill('mi SSN es 123456789');
  await editor.press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(page.getByRole('dialog')).toContainText('editor did not confirm');
  await expect(editor).toHaveText('mi SSN es 123456789');
  expect(bodies).toEqual([]);
});

test.describe('demo page features', () => {
  const rows = async (p: Page) => (await p.request.get('/api/submissions')).json();
  test.beforeEach(async ({ page }) => {
    await page.request.delete('/api/submissions');
    await page.goto('/');
  });
  test('the redaction notice disappears once you send', async ({ page }) => {
    await page.locator('#prompt').fill('Customer SSN: 123-45-6789.');
    await page.locator('#prompt').press('Enter');
    await page.getByRole('button', { name: 'Redact draft' }).click();
    await expect(page.locator('[data-boundry-notice]')).toBeVisible();
    await page.locator('#prompt').press('Enter');
    await expect(page.locator('#submissions li')).toHaveCount(1);
    await expect(page.locator('[data-boundry-notice]')).toHaveCount(0);
  });
  test('company terms from Settings ask for review', async ({ page, context, extensionId }) => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.locator('#terms').fill('Acme Corporation\nProject Juniper');
    await options.locator('#save-terms').click();
    await expect(options.locator('#terms-status')).toHaveText('Settings saved on this device.');
    await options.locator('.panel').screenshot({ path: 'docs/results/v03-settings-terms.png' });
    await options.locator('#terms').fill('ab');
    await options.locator('#save-terms').click();
    await expect(options.locator('#terms-status')).toContainText('3–100 characters');
    await page.locator('#prompt').fill('Summarize the Q4 report. Customer: Acme Corporation.');
    await page.locator('#prompt').press('Enter');
    await expect(page.getByRole('dialog')).toContainText('Company terms');
    await page.waitForTimeout(400);
    await page.screenshot({ path: 'docs/results/v03-company-term.png' });
    await page.getByRole('button', { name: 'Redact draft' }).click();
    await expect(page.locator('#prompt')).toHaveValue(
      'Summarize the Q4 report. Customer: [REDACTED_CONFIDENTIAL].',
    );
    expect(await rows(page)).toEqual([]);
  });
  test('activity counts appear in the popup and export without any message text', async ({
    page,
    context,
    extensionId,
  }) => {
    await page.locator('#prompt').fill('Customer SSN: 123-45-6789.');
    await page.locator('#prompt').press('Enter');
    await page.getByRole('button', { name: 'Redact draft' }).click();
    await expect(page.locator('#prompt')).toHaveValue('Customer SSN: [REDACTED_SSN].');
    // The user sees this notice once Boundry has confirmed the editor kept the redaction.
    await expect(page.locator('[data-boundry-notice]')).toBeVisible();
    await page.locator('#prompt').fill('Draft a reply to alex@example.com.');
    await page.locator('#prompt').press('Enter');
    await page.getByRole('button', { name: 'Send anyway' }).click();
    await expect(page.locator('#submissions li')).toHaveCount(1);
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 360, height: 600 });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#stat-blocked')).toHaveText('1');
    await expect(popup.locator('#stat-warned')).toHaveText('1');
    await expect(popup.locator('#stat-redacted')).toHaveText('1');
    await expect(popup.locator('#stat-sentAnyway')).toHaveText('1');
    await popup.locator('.panel').screenshot({ path: 'docs/results/v03-popup-activity.png' });
    const [download] = await Promise.all([
      popup.waitForEvent('download'),
      popup.locator('#export').click(),
    ]);
    const exported = await readFile((await download.path())!, 'utf8');
    expect(exported).toContain('"ssn": 2');
    expect(exported).not.toContain('123-45-6789');
    expect(exported).not.toContain('alex@example.com');
    await popup.locator('#clear').click();
    await expect(popup.locator('#stat-blocked')).toHaveText('0');
  });
});

// Every way a send can be stopped must still show the dialog when the draft is sensitive:
// a silent block looks like a broken product (seen in a live demo).
test.describe('never block silently', () => {
  test('site still answering: sensitive text shows the dialog', async ({ context, page }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await page.locator('.trailing').evaluate((el) => {
      const stop = document.createElement('button');
      stop.setAttribute('aria-label', 'Stop response');
      stop.textContent = 'Stop';
      el.append(stop);
    });
    await geminiBox(page).fill('mi SSN es 123456789');
    await geminiBox(page).press('Enter');
    await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
    expect(bodies).toEqual([]);
  });
  test('previous send not yet confirmed: new sensitive text shows the dialog', async ({
    context,
    page,
  }) => {
    const bodies: string[] = [];
    await context.route('https://claude.ai/**', async (route) => {
      if (new URL(route.request().url()).pathname === '/api/append_message') {
        bodies.push(JSON.parse(route.request().postData()!).text);
        await new Promise((r) => setTimeout(r, 4000)); // slow site: editor not cleared yet
        await route.fulfill({ status: 200, body: '{}' });
      } else await route.fulfill({ status: 200, body: claude, contentType: 'text/html' });
    });
    await page.goto('https://claude.ai/new');
    const editor = page.getByRole('textbox', { name: 'Write your prompt to Claude' });
    await editor.fill('Explain hashing');
    await editor.press('Enter');
    await expect.poll(() => bodies).toEqual(['Explain hashing']);
    await editor.fill('mi SSN es 123456789');
    await editor.press('Enter');
    await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
    expect(bodies).toEqual(['Explain hashing']);
  });
  test('composer not recognized: Enter and Send still explain', async ({ context, page }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await page
      .locator('rich-textarea')
      .evaluate((el) => el.parentElement!.append(el.cloneNode(true)));
    const first = page.getByRole('textbox', { name: 'Enter a prompt for Gemini' }).first();
    await first.fill('My API token is BOUNDRY_TEST_TOKEN_0123456789ABCDEF');
    await first.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('Tokens & API keys');
    await expect(page.locator('boundry-status')).toHaveText('Boundry unavailable');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByRole('dialog')).toContainText('Tokens & API keys');
    expect(bodies).toEqual([]);
  });
  test('two Send-like buttons: the click is still checked', async ({ context, page }) => {
    const bodies = await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await page.locator('.trailing').evaluate((el) => {
      const twin = document.createElement('button');
      twin.setAttribute('aria-label', 'Send message');
      twin.textContent = 'Send (variant)';
      el.append(twin);
    });
    const send = page.getByRole('button', { name: 'Send message' }).first();
    await geminiBox(page).fill('Card 4111 1111 1111 1111');
    await send.click();
    await expect(page.getByRole('dialog')).toContainText('Payment cards');
    expect(bodies).toEqual([]);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await geminiBox(page).fill('Explain hashing');
    await send.click();
    await expect.poll(() => bodies).toEqual([{ text: 'Explain hashing', files: [] }]);
  });
  test('the paste notice disappears as soon as the box is emptied', async ({ context, page }) => {
    await site(context, 'https://gemini.google.com', gemini, '/_/model');
    await page.goto('https://gemini.google.com/app');
    await geminiBox(page).click();
    await geminiBox(page).evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'mail ana@example.com');
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }),
      );
      document.execCommand('insertText', false, 'mail ana@example.com');
    });
    await expect(page.locator('[data-boundry-notice]')).toBeVisible();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await expect(page.locator('[data-boundry-notice]')).toHaveCount(0, { timeout: 500 });
  });
});

test('the paste notice sits above the whole message box, even for long text', async ({
  context,
  page,
}) => {
  // ChatGPT-shaped: the box sits low on the page, grows with the text, then scrolls internally.
  const html = `<!doctype html><html><body style="margin:0;height:100vh;display:flex;flex-direction:column;justify-content:flex-end">
<form style="margin:0 40px 40px"><div data-composer-body style="border:1px solid #888;border-radius:24px;padding:16px">
<div style="max-height:220px;overflow:auto"><div class="ProseMirror" role="textbox" aria-label="Ask ChatGPT" contenteditable="true" style="white-space:pre-wrap"></div></div>
<button type="submit" data-testid="send-button" aria-label="Send prompt">Send</button></div></form></body></html>`;
  await context.route('https://chatgpt.com/**', (route) =>
    route.fulfill({ status: 200, body: html, contentType: 'text/html' }),
  );
  await page.goto('https://chatgpt.com/');
  const editor = page.getByRole('textbox', { name: 'Ask ChatGPT' });
  const long = `Hi team, our contact is jane.smith@example.com. ${'Routine context about the account and the quarter. '.repeat(40)}SSN 123-45-6789.`;
  await editor.click();
  await editor.evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }),
    );
    document.execCommand('insertText', false, text);
  }, long);
  const notice = page.locator('[data-boundry-notice]');
  await expect(notice).toBeVisible();
  await page.waitForTimeout(400); // let the box finish growing and the notice follow it
  const box = (await page.locator('[data-composer-body]').boundingBox())!;
  const tip = (await notice.boundingBox())!;
  expect(tip.y + tip.height).toBeLessThanOrEqual(box.y);
  expect(tip.x).toBeGreaterThanOrEqual(box.x - 1);
  await page.screenshot({ path: 'docs/results/v04-notice-above-box.png' });
});
