import { test, expect } from './fixtures';

// The real Lexical editor (as used by Microsoft 365 Copilot) mounted on an inline <span> root with
// M365's ids. Loads Lexical from esm.sh, so it is opt-in: LEXICAL=1 (see playwright.config.ts).

const V = '0.21.0';
const page365 = `<!doctype html><html><body>
<div id="m365-chat-input-shared-container"><div><div class="fai-BebopLiteChatInput"><div class="fai-BebopLiteChatInput__inputWrapper"><span class="fai-EditorInput"><span id="m365-chat-editor-target-element" class="fai-EditorInput__input" role="textbox" aria-label="Message Copilot" contenteditable="true" style="display:block;min-height:24px"></span></span></div>
<button data-testid="PlusMenuButton" aria-label="Add and manage sources" type="button">+</button><button class="fui-Button fai-SendButton" aria-label="Send" type="submit">Send</button></div></div></div>
<script type="module">
import { createEditor, $getRoot, KEY_ENTER_COMMAND, COMMAND_PRIORITY_HIGH } from 'https://esm.sh/lexical@${V}';
import { registerRichText } from 'https://esm.sh/@lexical/rich-text@${V}?deps=lexical@${V}';
const root = document.getElementById('m365-chat-editor-target-element');
const editor = createEditor({ namespace: 'm365', onError: (e) => console.error(e) });
editor.setRootElement(root);
registerRichText(editor);
const send = document.querySelector('.fai-SendButton');
editor.registerCommand(KEY_ENTER_COMMAND, (e) => {
  if (e && !e.shiftKey) { e.preventDefault(); send.click(); return true; }
  return false;
}, COMMAND_PRIORITY_HIGH);
send.addEventListener('click', () => {
  const text = editor.getEditorState().read(() => $getRoot().getTextContent());
  if (text.trim()) fetch('/send', { method: 'POST', body: JSON.stringify({ text }) });
});
window.lexicalReady = true;
</script></body></html>`;

test('real Lexical on a span root: redaction replaces the whole draft', async ({
  context,
  page,
}) => {
  const bodies: string[] = [];
  await context.route('https://copilot.cloud.microsoft/**', async (route) => {
    if (new URL(route.request().url()).pathname === '/send') {
      bodies.push(JSON.parse(route.request().postData()!).text);
      await route.fulfill({ status: 200, body: '{}' });
    } else await route.fulfill({ status: 200, body: page365, contentType: 'text/html' });
  });
  await page.goto('https://copilot.cloud.microsoft/chat');
  await page.waitForFunction(() => (window as unknown as { lexicalReady?: boolean }).lexicalReady);
  const editor = page.getByRole('textbox', { name: 'Message Copilot' });
  await editor.click();
  await page.keyboard.type('Summarize the Q4 report. Customer: Acme Corporation.');
  await page.keyboard.press('Enter');
  // Company terms are not configured here; use an email so the dialog offers redaction.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(bodies).toEqual(['Summarize the Q4 report. Customer: Acme Corporation.']);
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('Write to ana@example.com today');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Email addresses');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(page.locator('[data-boundry-notice]')).toBeVisible();
  await expect(editor).toHaveText('Write to [REDACTED_EMAIL] today');
  await page.keyboard.press('Enter');
  await expect.poll(() => bodies.at(-1)).toBe('Write to [REDACTED_EMAIL] today');
});
