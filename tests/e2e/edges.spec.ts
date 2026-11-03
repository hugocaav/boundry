import { test, expect } from './fixtures';
import type { BrowserContext, Page } from '@playwright/test';
const fixture = `<!doctype html><html><head><style>[contenteditable]{min-height:80px;border:1px solid #ccc;white-space:pre-wrap}</style></head><body><button type="submit" id="outside">Unrelated</button><section data-composer-body><div><div role="textbox" aria-label="Ask ChatGPT" class="ProseMirror" contenteditable="true"></div></div><button type="button" id="stop">Stop unrelated</button><button type="submit" aria-label="Send"><svg width="20" height="20"><path d="M0 0h20v20z"/></svg></button><div id="result"></div></section><script>
const e=document.querySelector('[contenteditable]'),b=document.querySelector('button[aria-label="Send"]');let model='';
e.addEventListener('input',()=>{const ps=Array.from(e.children);model=ps.length&&ps.every(n=>n.tagName==='P')?ps.map(p=>p.innerText).join('\\n'):e.innerText;});
e.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();b.click();}});
b.addEventListener('click',()=>{const text=model;if(!text.trim())return;b.disabled=true;fetch('/backend-api/conversation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})}).then(r=>{if(!r.ok)throw Error();document.querySelector('#result').textContent=text;e.innerText='';e.dispatchEvent(new Event('input',{bubbles:true}));b.disabled=false;}).catch(()=>{b.disabled=false;});});
</script></body></html>`;
async function setup(context: BrowserContext) {
  const bodies: string[] = [];
  await context.route('https://chatgpt.com/**', async (route) => {
    if (new URL(route.request().url()).pathname === '/backend-api/conversation') {
      bodies.push(JSON.parse(route.request().postData()!).text);
      await new Promise((r) => setTimeout(r, 120));
      await route.fulfill({ status: 200, body: '{}', contentType: 'application/json' });
    } else await route.fulfill({ status: 200, body: fixture, contentType: 'text/html' });
  });
  return bodies;
}
const editor = (p: Page) => p.getByRole('textbox', { name: 'Ask ChatGPT' });
test('no id or form: nested Send icon and Enter both block', async ({ context, page }) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).fill('SSN 123-45-6789');
  await page.locator('button[aria-label="Send"] svg').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(bodies).toEqual([]);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor(page).press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(bodies).toEqual([]);
});
test('redaction syncs controlled model without autosend and exact body is sanitized', async ({
  context,
  page,
}) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).evaluate((el) => {
    const paragraphs = ['😀 SSN 123-45-6789', '中文'].map((text) => {
      const p = document.createElement('p');
      p.textContent = text;
      return p;
    });
    el.replaceChildren(...paragraphs);
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await editor(page).press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(editor(page)).toContainText('[REDACTED_SSN]');
  expect(bodies).toEqual([]);
  await editor(page).press('Enter');
  await expect.poll(() => bodies).toEqual(['😀 SSN [REDACTED_SSN]\n中文']);
});
test('double click plus Enter cannot duplicate safe sends', async ({ context, page }) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).fill('Public demo question');
  await page.getByRole('button', { name: 'Send', exact: true }).dblclick();
  await editor(page).press('Enter');
  await expect.poll(() => bodies.length).toBe(1);
  await page.waitForTimeout(300);
  expect(bodies).toEqual(['Public demo question']);
});
test('Stop and unrelated submit are not Send', async ({ context, page }) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).fill('SSN 123-45-6789');
  await page.locator('#outside').click();
  await page.locator('#stop').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(bodies).toEqual([]);
});
test('attachments block safe text', async ({ context, page }) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await page.locator('[data-composer-body]').evaluate((el) => {
    const chip = document.createElement('div');
    chip.dataset.boundryAttachment = '';
    el.append(chip);
  });
  await editor(page).fill('Public question');
  await editor(page).press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Remove the attachment');
  expect(bodies).toEqual([]);
});
test('navigation invalidates review; replacement editor still protected', async ({
  context,
  page,
}) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).fill('alex@example.com');
  await editor(page).press('Enter');
  await page.evaluate(() => history.pushState({}, '', '/c/synthetic'));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await editor(page).evaluate((el) => el.replaceWith(el.cloneNode(true)));
  await editor(page).fill('SSN 123-45-6789');
  await editor(page).press('Enter');
  await expect(page.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  expect(bodies).toEqual([]);
});
test('two pages isolate approvals and drafts', async ({ context, page }) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  const second = await context.newPage();
  await second.goto('https://chatgpt.com/');
  await editor(page).fill('alex@example.com');
  await editor(page).press('Enter');
  await editor(second).fill('SSN 123-45-6789');
  await editor(second).press('Enter');
  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect.poll(() => bodies).toEqual(['alex@example.com']);
  await expect(second.getByText('SUBMISSION BLOCKED', { exact: true })).toBeVisible();
  await expect(editor(second)).toHaveText('SSN 123-45-6789');
});
test('failed sends time out without retry or losing draft', async ({ context, page }) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await page.route('**/backend-api/conversation', async (route) => {
    bodies.push(JSON.parse(route.request().postData()!).text);
    await route.fulfill({ status: 503, body: '{}' });
  });
  await editor(page).fill('Public failure demo');
  await editor(page).press('Enter');
  await expect.poll(() => bodies.length).toBe(1);
  await editor(page).press('Enter');
  expect(bodies).toHaveLength(1);
  await expect(page.getByRole('dialog')).toContainText('15 seconds', { timeout: 18000 });
  expect(bodies).toHaveLength(1);
  await expect(editor(page)).toHaveText('Public failure demo');
});
test('settings update invalidates review', async ({ context, page, extensionId }) => {
  await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).fill('alex@example.com');
  await editor(page).press('Enter');
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.locator('#enabled').uncheck();
  await expect(options.locator('#status')).toHaveText('Settings saved on this device.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('ambiguous composers cannot send', async ({ context, page }) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).fill('SSN 123-45-6789');
  await editor(page).evaluate((e) => e.parentElement?.append(e.cloneNode(true)));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  expect(bodies).toEqual([]);
});

test('blank logical paragraphs and trailing Unicode survive redaction', async ({
  context,
  page,
}) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await editor(page).evaluate((el) => {
    el.replaceChildren(
      ...['😀 SSN 123-45-6789', '', '中文'].map((text) => {
        const p = document.createElement('p');
        p.textContent = text;
        return p;
      }),
    );
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await editor(page).press('Enter');
  await page.getByRole('button', { name: 'Redact draft' }).click();
  await expect(editor(page)).toContainText('[REDACTED_SSN]');
  expect(bodies).toEqual([]);
  await editor(page).press('Enter');
  await expect.poll(() => bodies).toEqual(['😀 SSN [REDACTED_SSN]\n\n中文']);
});

test('no Send button: ordinary clicks are never intercepted as submissions', async ({
  context,
  page,
}) => {
  const bodies = await setup(context);
  await page.goto('https://chatgpt.com/');
  await page.locator('button[aria-label="Send"]').evaluate((el) => el.remove());
  await page.locator('#result').evaluate((el) => {
    el.textContent = 'Ordinary page surface';
    el.addEventListener('click', () => el.setAttribute('data-clicked', 'yes'));
  });
  await page.locator('#result').click();
  await expect(page.locator('#result')).toHaveAttribute('data-clicked', 'yes');
  await editor(page).fill('SSN 123-45-6789');
  await page.locator('#result').evaluate((el) => el.removeAttribute('data-clicked'));
  await page.locator('#result').click();
  await expect(page.locator('#result')).toHaveAttribute('data-clicked', 'yes');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(bodies).toEqual([]);
});

for (const text of [
  'mi SSN es 123456789',
  'My SSN is 123456789',
  'Mi SSN completo para el formulario es 123456789',
  '{"ssn": "123456789"}',
]) {
  test(`natural-language compact SSN blocks Enter/click and redacts exact body: ${text}`, async ({
    context,
    page,
  }) => {
    const bodies = await setup(context);
    await page.goto('https://chatgpt.com/');
    await editor(page).fill(text);
    await editor(page).press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(bodies).toEqual([]);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(bodies).toEqual([]);
    await expect(page.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Redact draft', exact: true }).click();
    const sanitized = text.replace('123456789', '[REDACTED_SSN]');
    await expect(editor(page)).toHaveText(sanitized);
    expect(bodies).toEqual([]);
    await editor(page).press('Enter');
    await expect.poll(() => bodies).toEqual([sanitized]);
  });
}

for (const sample of [
  {
    text: 'Mi token de acceso es (abcdefghijklmnop).',
    expected: 'Mi token de acceso es ([REDACTED_TOKEN]).',
  },
  {
    text: '😀 mi SSN completo es １２３４５６７８９; correo: 用户@例子.公司; mi token es abcdefghijklmnop.',
    expected:
      '😀 mi SSN completo es [REDACTED_SSN]; correo: [REDACTED_EMAIL]; mi token es [REDACTED_TOKEN].',
  },
]) {
  test(`expanded profile preserves exact controlled-editor payload: ${sample.text}`, async ({
    context,
    page,
  }) => {
    const bodies = await setup(context);
    await page.goto('https://chatgpt.com/');
    await editor(page).fill(sample.text);
    await editor(page).press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(bodies).toEqual([]);
    await page.getByRole('button', { name: 'Redact draft', exact: true }).click();
    await expect(editor(page)).toHaveText(sample.expected);
    expect(bodies).toEqual([]);
    await editor(page).press('Enter');
    await expect.poll(() => bodies).toEqual([sample.expected]);
  });
}
